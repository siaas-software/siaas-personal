//go:build windows && amd64

package main

import (
	"bytes"
	"image"
	"image/png"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"testing"
	"time"
	"unsafe"
)

func TestSeed(t *testing.T) {
	for _, args := range [][]string{nil, {"0", "1"}, {"-1"}, {"00"}, {"+1"}, {"2147483648"}, {"--help"}} {
		if _, err := seedArg(args); err == nil {
			t.Fatalf("accepted %v", args)
		}
	}
	for _, s := range []string{"0", "2147483647"} {
		if _, err := seedArg([]string{s}); err != nil {
			t.Fatal(err)
		}
	}
}

func TestOutputIntegrity(t *testing.T) {
	path := filepath.Join(t.TempDir(), "result.png")
	var data bytes.Buffer
	if err := png.Encode(&data, image.NewGray(image.Rect(0, 0, 256, 256))); err != nil {
		t.Fatal(err)
	}
	valid := data.Bytes()
	for _, tc := range []struct {
		data  []byte
		valid bool
	}{
		{valid, true}, {valid[:len(valid)-1], false}, {append(bytes.Clone(valid), valid[len(valid)-12:]...), false},
	} {
		if err := os.WriteFile(path, tc.data, 0600); err != nil {
			t.Fatal(err)
		}
		if (verifyPNG(path) == nil) != tc.valid {
			t.Fatal("unexpected PNG result")
		}
	}
}

func fixture(t *testing.T, job syscall.Handle, childTest string) syscall.ProcessInformation {
	t.Helper()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	pi, err := launchSuspended(job, exe, syscall.EscapeArg(exe)+" -test.run=^"+childTest+"$ -test.timeout=15s", t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { syscall.CloseHandle(pi.Thread); syscall.CloseHandle(pi.Process) })
	return pi
}

func childOnly(t *testing.T) {
	t.Helper()
	if len(os.Args) != 3 || os.Args[1] != "-test.run=^"+t.Name()+"$" || os.Args[2] != "-test.timeout=15s" {
		t.Skip("subprocess fixture")
	}
}

func TestBoundedChild(t *testing.T) {
	childOnly(t)
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	if err := exec.Command(exe, "-test.run=^$").Run(); err == nil {
		t.Fatal("active process limit allowed another process")
	}
}

func TestSleepingChild(t *testing.T) { childOnly(t); time.Sleep(10 * time.Second) }

func TestCreationTimeMembershipAndLimits(t *testing.T) {
	job, err := newJob()
	if err != nil {
		t.Fatal(err)
	}
	defer syscall.CloseHandle(job)
	pi := fixture(t, job, "TestBoundedChild")
	if err := supervise(job, pi, make(chan struct{}), time.Now().Add(5*time.Second)); err != nil {
		t.Fatal(err)
	}
	info, err := readJob(job)
	if err != nil || info.peakJob == 0 {
		t.Fatal("missing job accounting", err)
	}
}

func TestCloseKillsSuspendedChild(t *testing.T) {
	job, err := newJob()
	if err != nil {
		t.Fatal(err)
	}
	pi := fixture(t, job, "TestSleepingChild")
	cancel := make(chan struct{})
	close(cancel)
	if err := supervise(job, pi, cancel, time.Now().Add(time.Second)); err == nil {
		t.Error("accepted cancelled operation")
	}
	if err := syscall.CloseHandle(job); err != nil {
		t.Fatal(err)
	}
	event, err := syscall.WaitForSingleObject(pi.Process, 5000)
	if err != nil || event != syscall.WAIT_OBJECT_0 {
		t.Fatal("suspended process survived job close", event, err)
	}
}

func TestDeadlineAndKillRunningJob(t *testing.T) {
	job, err := newJob()
	if err != nil {
		t.Fatal(err)
	}
	pi := fixture(t, job, "TestSleepingChild")
	if err := supervise(job, pi, make(chan struct{}), time.Now().Add(250*time.Millisecond)); err == nil {
		t.Error("accepted timed-out operation")
	}
	if err := syscall.CloseHandle(job); err != nil {
		t.Fatal(err)
	}
	event, err := syscall.WaitForSingleObject(pi.Process, 5000)
	if err != nil || event != syscall.WAIT_OBJECT_0 {
		t.Fatal("running process survived job close", event, err)
	}
}

func TestBackendStatusFixture(t *testing.T) { childOnly(t); os.Exit(73) }

func TestNativeBackendExitReceipt(t *testing.T) {
	job, err := newJob()
	if err != nil {
		t.Fatal(err)
	}
	defer syscall.CloseHandle(job)
	pi := fixture(t, job, "TestBackendStatusFixture")
	err = supervise(job, pi, make(chan struct{}), time.Now().Add(5*time.Second))
	if err == nil {
		t.Fatal("missing failure")
	}
	code, line := exitDiagnostic(err)
	if code != 14 || line != "backend exit 73" {
		t.Fatalf("unexpected failure %d %s", code, line)
	}
}

func TestVulkanAMD64ABI(t *testing.T) {
	var m vkMemory
	for _, p := range [][2]uintptr{
		{unsafe.Sizeof(vkAppInfo{}), 48}, {unsafe.Sizeof(vkInstanceInfo{}), 64},
		{unsafe.Sizeof(vkProperties{}), 824}, {unsafe.Sizeof(vkProperties2{}), 840},
		{unsafe.Sizeof(vkFeatures2{}), 240}, {unsafe.Sizeof(vkStorage16{}), 32},
		{unsafe.Sizeof(vkIDProperties{}), 64}, {unsafe.Sizeof(vkDriverProperties{}), 536},
		{unsafe.Sizeof(m), 536}, {unsafe.Sizeof(vkBudget{}), 272}, {unsafe.Sizeof(vkQueueFamily{}), 24},
		{unsafe.Offsetof(m.HeapCount), 276}, {unsafe.Offsetof(m.Heaps), 280},
	} {
		if p[0] != p[1] {
			t.Fatal(p)
		}
	}
	for d, value := range admissionExit {
		code, line := exitDiagnostic(d)
		if code != value || line != string(d) {
			t.Fatal(code, line)
		}
	}
}
