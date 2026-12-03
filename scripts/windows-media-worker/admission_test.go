package main

import (
	"strings"
	"testing"
)

func oldDevice() gpuAdmission {
	return gpuAdmission{Name: "Intel(R) Iris(R) Xe Graphics", Vendor: 0x8086, DeviceID: 42913, DeviceType: 1, DriverID: 5, API: 4206856, InstanceAPI: 4206856, Driver: 1659737, DeviceUUID: strings.Repeat("1", 32), DriverUUID: strings.Repeat("2", 32), WindowsDriver: "31.0.101.4953"}
}
func TestCompatibility(t *testing.T) {
	for _, c := range []struct {
		api  uint32
		want error
	}{{4206856, nil}, {minimumAPI, nil}, {1<<22 | 4<<12 | 309, nil}, {4206857, nil}, {minimumAPI - 1, unsupportedAPI}, {1<<29 | minimumAPI, unsupportedAPI}} {
		g := oldDevice()
		g.API = c.api
		if got := g.adapter(); got != c.want {
			t.Fatalf("%d: %v", c.api, got)
		}
	}
	for _, mutate := range []func(*gpuAdmission){func(g *gpuAdmission) { g.DeviceID++ }, func(g *gpuAdmission) { g.DriverID++ }, func(g *gpuAdmission) { g.Vendor++ }, func(g *gpuAdmission) { g.DeviceType++ }, func(g *gpuAdmission) { g.Name = "Other" }} {
		g := oldDevice()
		mutate(&g)
		if g.adapter() != unsupportedAdapter {
			t.Fatal(g)
		}
	}
}
func TestQualificationAndBinding(t *testing.T) {
	g := oldDevice()
	binding := g.binding()
	if err := g.verify(binding, g.WindowsDriver, backendSHA); err != nil {
		t.Fatal(err)
	}
	g.DriverUUID = strings.Repeat("3", 32)
	if g.verify(binding, g.WindowsDriver, backendSHA) != driverMismatch {
		t.Fatal("driver UUID")
	}
	g = oldDevice()
	if g.verify(binding, "32.0.101.6737", backendSHA) != driverMismatch {
		t.Fatal("Windows driver")
	}
	if g.verify(binding, g.WindowsDriver, "other") != unqualified {
		t.Fatal("backend")
	}
	g.Driver++
	g.API = 1<<22 | 4<<12 | 309
	if g.verify(binding, g.WindowsDriver, backendSHA) != driverMismatch || g.verify(g.binding(), g.WindowsDriver, backendSHA) != unqualified {
		t.Fatal("unknown tuple admitted")
	}
}
func TestResourcesAndExtensions(t *testing.T) {
	for i, want := range []error{missingExtension, missingExtension, missingFeature, missingFeature, nil} {
		if got := checkCapabilities(i != 0, i != 1, i != 2, i != 3); got != want {
			t.Fatal(i, got)
		}
	}
	for _, c := range []struct {
		budget, usage uint64
		want          error
	}{{2 << 30, 0, nil}, {2 << 30, 1, insufficientHeap}, {1, 2, insufficientHeap}, {5 << 30, 0, invalidBudget}} {
		_, got := availableHeap([]memoryType{{3, 0}}, []vkHeap{{Size: 4 << 30, Flags: 1}}, [16]uint64{c.budget}, [16]uint64{c.usage})
		if got != c.want {
			t.Fatal(c, got)
		}
	}
}
func TestOverridesAndDiagnosticCodes(t *testing.T) {
	for _, v := range []string{"vk_icd_filenames=x", "VULKAN_SDK=", "GGML_VK_VISIBLE_DEVICES=0", "GGML_SCHED_DEBUG=2"} {
		if checkEnvironment([]string{v}) != overrideDetected {
			t.Fatal(v)
		}
	}
	if checkEnvironment([]string{"SystemRoot=x", "GGML_SCHED_DEBUG=1"}) != nil {
		t.Fatal("debug environment")
	}
	seen := map[int]bool{}
	for _, d := range []admissionCode{loaderMissing, instanceFailed, enumerationMismatch, unsupportedAdapter, unsupportedAPI, missingExtension, missingFeature, invalidBudget, insufficientHeap, overrideDetected, driverMismatch, unqualified} {
		v := admissionExit[d]
		if v < 30 || v > 41 || seen[v] {
			t.Fatal(d, v)
		}
		seen[v] = true
	}
}

func TestEnrolledTuplesAndStaleBindings(t *testing.T) {
	older := oldDevice()
	newer := older
	newer.API, newer.Driver, newer.WindowsDriver = 4210997, 1661521, "32.0.101.6737"
	for _, pair := range [][2]gpuAdmission{{older, newer}, {newer, older}} {
		g, other := pair[0], pair[1]
		if err := g.adapter(); err != nil {
			t.Fatal(err)
		}
		if err := g.verify(g.binding(), g.WindowsDriver, backendSHA); err != nil {
			t.Fatalf("enrolled %s: %v", g.WindowsDriver, err)
		}
		for _, change := range []func(*gpuAdmission){
			func(x *gpuAdmission) { x.WindowsDriver = other.WindowsDriver },
			func(x *gpuAdmission) { x.API = other.API },
			func(x *gpuAdmission) { x.Driver = other.Driver },
		} {
			mixed := g
			change(&mixed)
			if got := mixed.verify(mixed.binding(), mixed.WindowsDriver, backendSHA); got != unqualified {
				t.Fatalf("mixed tuple: %v", got)
			}
		}
		if g.verify(g.binding(), g.WindowsDriver, "unreviewed") != unqualified {
			t.Fatal("unreviewed backend")
		}
		for _, change := range []func(*gpuAdmission){
			func(x *gpuAdmission) { x.DeviceUUID = strings.Repeat("3", 32) },
			func(x *gpuAdmission) { x.DriverUUID = strings.Repeat("4", 32) },
			func(x *gpuAdmission) { x.API = other.API },
			func(x *gpuAdmission) { x.Driver = other.Driver },
		} {
			live := g
			change(&live)
			if live.verify(g.binding(), g.WindowsDriver, backendSHA) != driverMismatch {
				t.Fatal("accepted stale preflight")
			}
		}
		if g.verify(g.binding(), other.WindowsDriver, backendSHA) != driverMismatch {
			t.Fatal("stale OS driver")
		}
	}
}
