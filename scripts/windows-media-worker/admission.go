package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"strings"
)

type admissionCode string

// Stable worker exit values are retained by the application trace.
var admissionExit = map[admissionCode]int{
	loaderMissing: 30, instanceFailed: 31, enumerationMismatch: 32, unsupportedAdapter: 33,
	unsupportedAPI: 34, missingExtension: 35, missingFeature: 36, invalidBudget: 37,
	insufficientHeap: 38, overrideDetected: 39, driverMismatch: 40, unqualified: 41,
}

func (d admissionCode) Error() string { return string(d) }

const (
	loaderMissing       admissionCode = "VK_LOADER_MISSING"
	instanceFailed      admissionCode = "VK_INSTANCE_FAILED"
	enumerationMismatch admissionCode = "VK_ADAPTER_ENUMERATION"
	unsupportedAdapter  admissionCode = "VK_ADAPTER_UNSUPPORTED"
	unsupportedAPI      admissionCode = "VK_API_UNSUPPORTED"
	missingExtension    admissionCode = "VK_EXTENSION_MISSING"
	missingFeature      admissionCode = "VK_FEATURE_MISSING"
	invalidBudget       admissionCode = "VK_BUDGET_INVALID"
	insufficientHeap    admissionCode = "VK_HEAP_INSUFFICIENT"
	overrideDetected    admissionCode = "VK_DRIVER_OVERRIDE"
	driverMismatch      admissionCode = "VK_DRIVER_MISMATCH"
	unqualified         admissionCode = "VK_PROFILE_UNQUALIFIED"
	minimumAPI                        = 1<<22 | 2<<12
	backendSHA                        = "f1a0363afae20dbf9926575b82fabbd9cbabf8f547d084002b4b832fcfaf0604"
)

type gpuAdmission struct {
	Name          string `json:"device"`
	InstanceAPI   uint32 `json:"instanceApiVersion"`
	API           uint32 `json:"vulkanApiVersion"`
	Driver        uint32 `json:"driverVersion"`
	Vendor        uint32 `json:"vendorId"`
	DeviceID      uint32 `json:"deviceId"`
	DeviceType    uint32 `json:"deviceType"`
	DriverID      uint32 `json:"driverId"`
	DeviceUUID    string `json:"deviceUUID"`
	WindowsDriver string `json:"windowsDriver"`
	DriverUUID    string `json:"driverUUID"`
	Free          uint64 `json:"availableLocalHeapBytes"`
}

type profile struct {
	Backend, WindowsDriver string
	API, Driver            uint32
}

//go:embed profiles.json
var profileData []byte

func compatibleAPI(v uint32) bool { return v>>22 == 1 && v >= minimumAPI }
func (g gpuAdmission) adapter() error {
	if g.Name != "Intel(R) Iris(R) Xe Graphics" || g.Vendor != 0x8086 || g.DeviceID != 0xa7a1 || g.DeviceType != 1 {
		return unsupportedAdapter
	}
	if !compatibleAPI(g.InstanceAPI) || !compatibleAPI(g.API) {
		return unsupportedAPI
	}
	if g.DriverID != 5 || g.Driver == 0 {
		return unsupportedAdapter
	}
	return nil
}
func (g gpuAdmission) binding() string {
	return fmt.Sprintf("%d:%d:%s:%s", g.API, g.Driver, g.DeviceUUID, g.DriverUUID)
}
func (g gpuAdmission) qualify(osDriver, backend string) error {
	var profiles []profile
	if g.DriverUUID == "" || g.DeviceUUID == "" || g.DriverUUID == strings.Repeat("0", 32) || g.DeviceUUID == strings.Repeat("0", 32) {
		return unqualified
	}
	if json.Unmarshal(profileData, &profiles) == nil && backend == backendSHA {
		for _, p := range profiles {
			if p.Driver == g.Driver && p.API == g.API && p.WindowsDriver == osDriver && p.Backend == backend {
				return nil
			}
		}
	}
	return unqualified
}
func (g gpuAdmission) verify(binding, osDriver, backend string) error {
	if binding != g.binding() || osDriver == "" || osDriver != g.WindowsDriver {
		return driverMismatch
	}
	return g.qualify(osDriver, backend)
}
func checkEnvironment(entries []string) error {
	for _, entry := range entries {
		key, value, _ := strings.Cut(entry, "=")
		key = strings.ToUpper(key)
		if key == "GGML_SCHED_DEBUG" && value == "1" {
			continue
		}
		if strings.HasPrefix(key, "VK_") || strings.HasPrefix(key, "GGML_") || strings.HasPrefix(key, "VULKAN_") {
			return overrideDetected
		}
	}
	return nil
}

type vkHeap struct {
	Size  uint64
	Flags uint32
	_     uint32
}
type memoryType struct{ Flags, Heap uint32 }

func availableHeap(types []memoryType, heaps []vkHeap, budget, usage [16]uint64) (uint64, error) {
	if len(types) == 0 || len(heaps) == 0 {
		return 0, invalidBudget
	}
	var free uint64
	local := false
	for _, t := range types {
		if int(t.Heap) >= len(heaps) {
			return 0, invalidBudget
		}
		i := t.Heap
		if t.Flags&3 != 3 || heaps[i].Flags&1 == 0 {
			continue
		}
		local = true
		if heaps[i].Size == 0 || budget[i] > heaps[i].Size {
			return 0, invalidBudget
		}
		if budget[i] > usage[i] && budget[i]-usage[i] > free {
			free = budget[i] - usage[i]
		}
	}
	if !local {
		return 0, invalidBudget
	}
	if free < 2<<30 {
		return free, insufficientHeap
	}
	return free, nil
}
func checkCapabilities(budget, storage, storageFeature, compute bool) error {
	if !budget || !storage {
		return missingExtension
	}
	if !storageFeature || !compute {
		return missingFeature
	}
	return nil
}
