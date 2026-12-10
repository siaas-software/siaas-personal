//go:build windows && amd64

package main

import (
	"bytes"
	"encoding/hex"
	"encoding/json"
	"os"
	"runtime"
	"strings"

	"syscall"
	"unsafe"
)

// Structures follow the Vulkan x64 ABI. Without EXT_memory_budget, admission fails.
type vkAppInfo struct {
	Type               uint32
	Next, AppName      unsafe.Pointer
	AppVersion         uint32
	EngineName         unsafe.Pointer
	EngineVersion, API uint32
}
type vkInstanceInfo struct {
	Type           uint32
	Next           unsafe.Pointer
	Flags          uint32
	App            *vkAppInfo
	Layers         uint32
	LayerNames     unsafe.Pointer
	Extensions     uint32
	ExtensionNames unsafe.Pointer
}
type vkMemory struct {
	Type      uint32
	Next      unsafe.Pointer
	TypeCount uint32
	Types     [32]memoryType
	HeapCount uint32
	Heaps     [16]vkHeap
}
type vkBudget struct {
	Type          uint32
	Next          unsafe.Pointer
	Budget, Usage [16]uint64
}

// x64 VkPhysicalDeviceProperties begins with the identity fields below.
type vkProperties struct {
	_                                         [0]uint64
	API, Driver, Vendor, DeviceID, DeviceType uint32
	Name                                      [256]byte
	_                                         [548]byte
}
type vkDriverProperties struct {
	Type        uint32
	Next        unsafe.Pointer
	ID          uint32
	Name, Info  [256]byte
	Conformance [4]byte
}
type vkIDProperties struct {
	Type           uint32
	Next           unsafe.Pointer
	Device, Driver [16]byte
	LUID           [8]byte
	Node, Valid    uint32
}
type vkProperties2 struct {
	Type       uint32
	Next       unsafe.Pointer
	Properties vkProperties
}
type vkFeatures2 struct {
	Type     uint32
	Next     unsafe.Pointer
	Features [55]uint32
}
type vkStorage16 struct {
	Type                       uint32
	Next                       unsafe.Pointer
	Storage, Uniform, Push, IO uint32
}
type vkQueueFamily struct {
	Flags, Count, Timestamp uint32
	Granularity             [3]uint32
}

func vulkanAdmission(discoveryOnly bool) (result gpuAdmission, err error) {
	kernel := syscall.NewLazyDLL("kernel32.dll")
	name, _ := syscall.UTF16PtrFromString("vulkan-1.dll")
	lib, _, _ := kernel.NewProc("LoadLibraryExW").Call(uintptr(unsafe.Pointer(name)), 0, 0x800) // SYSTEM32
	if lib == 0 {
		return result, loaderMissing
	}
	dll := syscall.DLL{Name: "vulkan-1.dll", Handle: syscall.Handle(lib)}
	defer dll.Release()
	create, err := dll.FindProc("vkCreateInstance")
	if err != nil {
		return result, instanceFailed
	}
	destroy, err := dll.FindProc("vkDestroyInstance")
	if err != nil {
		return result, instanceFailed
	}
	devices, err := dll.FindProc("vkEnumeratePhysicalDevices")
	if err != nil {
		return result, enumerationMismatch
	}
	props, err := dll.FindProc("vkGetPhysicalDeviceProperties")
	if err != nil {
		return result, enumerationMismatch
	}
	result.InstanceAPI = 1 << 22
	if version, e := dll.FindProc("vkEnumerateInstanceVersion"); e == nil {
		rc, _, _ := version.Call(uintptr(unsafe.Pointer(&result.InstanceAPI)))
		if int32(rc) != 0 {
			return result, unsupportedAPI
		}
	}
	var pins runtime.Pinner
	defer pins.Unpin()
	app := &vkAppInfo{API: min(result.InstanceAPI, minimumAPI)}
	pins.Pin(app)
	info := vkInstanceInfo{Type: 1, App: app}
	var instance uintptr
	code, _, _ := create.Call(uintptr(unsafe.Pointer(&info)), 0, uintptr(unsafe.Pointer(&instance)))
	if int32(code) != 0 || instance == 0 {
		return result, instanceFailed
	}
	defer destroy.Call(instance, 0)
	var count uint32
	code, _, _ = devices.Call(instance, uintptr(unsafe.Pointer(&count)), 0)
	if int32(code) != 0 || count != 1 {
		return result, enumerationMismatch
	}
	var device uintptr
	code, _, _ = devices.Call(instance, uintptr(unsafe.Pointer(&count)), uintptr(unsafe.Pointer(&device)))
	if int32(code) != 0 || count != 1 || device == 0 {
		return result, enumerationMismatch
	}
	var property vkProperties
	props.Call(device, uintptr(unsafe.Pointer(&property)))
	result.Name = strings.Map(func(r rune) rune {
		if r < 32 || r > 126 {
			return '?'
		}
		return r
	}, string(bytes.SplitN(property.Name[:], []byte{0}, 2)[0]))
	result.API, result.Driver, result.Vendor, result.DeviceID, result.DeviceType = property.API, property.Driver, property.Vendor, property.DeviceID, property.DeviceType
	if compatibleAPI(result.InstanceAPI) && compatibleAPI(result.API) {
		proc, e := dll.FindProc("vkGetPhysicalDeviceProperties2")
		if e != nil {
			return result, unsupportedAPI
		}
		id := &vkIDProperties{Type: 1000071004}
		pins.Pin(id)
		driver := &vkDriverProperties{Type: 1000196000, Next: unsafe.Pointer(id)}
		pins.Pin(driver)
		p := vkProperties2{Type: 1000059001, Next: unsafe.Pointer(driver)}
		proc.Call(device, uintptr(unsafe.Pointer(&p)))
		result.DriverID = driver.ID
		result.DeviceUUID = hex.EncodeToString(id.Device[:])
		result.DriverUUID = hex.EncodeToString(id.Driver[:])
	}
	if result.Vendor == 0x8086 && result.DeviceID == 0xa7a1 {
		result.WindowsDriver = windowsDriverVersion()
	}
	if discoveryOnly {
		return result, nil
	}
	if err := result.adapter(); err != nil {
		return result, err
	}
	extensions, e := dll.FindProc("vkEnumerateDeviceExtensionProperties")
	if e != nil {
		return result, missingExtension
	}
	var n uint32
	code, _, _ = extensions.Call(device, 0, uintptr(unsafe.Pointer(&n)), 0)
	if int32(code) != 0 || n == 0 || n > 2048 {
		return result, missingExtension
	}
	type ext struct {
		Name    [256]byte
		Version uint32
	}
	entries := make([]ext, n)
	code, _, _ = extensions.Call(device, 0, uintptr(unsafe.Pointer(&n)), uintptr(unsafe.Pointer(&entries[0])))
	if int32(code) != 0 || int(n) > len(entries) {
		return result, missingExtension
	}
	var budget, storage bool
	for _, x := range entries[:n] {
		switch string(bytes.TrimRight(x.Name[:], "\x00")) {
		case "VK_EXT_memory_budget":
			budget = true
		case "VK_KHR_16bit_storage":
			storage = true
		}
	}
	if !budget || !storage {
		return result, missingExtension
	}
	features, e := dll.FindProc("vkGetPhysicalDeviceFeatures2")
	if e != nil {
		return result, missingFeature
	}
	f := &vkStorage16{Type: 1000083000}
	pins.Pin(f)
	f2 := vkFeatures2{Type: 1000059000, Next: unsafe.Pointer(f)}
	features.Call(device, uintptr(unsafe.Pointer(&f2)))
	queues, e := dll.FindProc("vkGetPhysicalDeviceQueueFamilyProperties")
	if e != nil {
		return result, missingFeature
	}
	var countQ uint32
	queues.Call(device, uintptr(unsafe.Pointer(&countQ)), 0)
	if countQ == 0 || countQ > 256 {
		return result, missingFeature
	}
	q := make([]vkQueueFamily, countQ)
	queues.Call(device, uintptr(unsafe.Pointer(&countQ)), uintptr(unsafe.Pointer(&q[0])))
	if int(countQ) > len(q) {
		return result, missingFeature
	}
	compute := false
	for _, family := range q[:countQ] {
		if family.Flags&2 != 0 && family.Count > 0 {
			compute = true
		}
	}
	if err := checkCapabilities(budget, storage, f.Storage == 1, compute); err != nil {
		return result, err
	}
	memory, e := dll.FindProc("vkGetPhysicalDeviceMemoryProperties2")
	if e != nil {
		return result, invalidBudget
	}
	b := &vkBudget{Type: 1000237000}
	pins.Pin(b)
	m := vkMemory{Type: 1000059006, Next: unsafe.Pointer(b)}
	memory.Call(device, uintptr(unsafe.Pointer(&m)))
	if m.HeapCount > 16 || m.TypeCount > 32 {
		return result, invalidBudget
	}
	result.Free, err = availableHeap(m.Types[:m.TypeCount], m.Heaps[:m.HeapCount], b.Budget, b.Usage)
	return result, err
}

func inspectVulkan(mode string) error {
	info, err := vulkanAdmission(mode == "--discover")
	if err != nil {
		return err
	}
	if mode == "--check-profile" {
		if err := info.qualify(info.WindowsDriver, backendSHA); err != nil {
			return err
		}
	}
	return json.NewEncoder(os.Stdout).Encode(info)
}
func verifyVulkanBudget() error {
	info, err := vulkanAdmission(false)
	if err != nil {
		return err
	}
	if os.Getenv("SIAAS_RC7_VULKAN_QUALIFICATION") != "1" {
		return unqualified
	}
	return info.verify(os.Getenv("SIAAS_RC7_VK_BINDING"), os.Getenv("SIAAS_RC7_WINDOWS_DRIVER"), os.Getenv("SIAAS_RC7_BACKEND_SHA256"))
}
