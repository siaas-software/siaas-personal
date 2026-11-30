//go:build windows && amd64

package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"runtime"
	"strconv"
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
type vkHeap struct {
	Size  uint64
	Flags uint32
	_     uint32
}
type vkMemory struct {
	Type      uint32
	Next      unsafe.Pointer
	TypeCount uint32
	Types     [32]struct{ Flags, Heap uint32 }
	HeapCount uint32
	Heaps     [16]vkHeap
}
type vkBudget struct {
	Type          uint32
	Next          unsafe.Pointer
	Budget, Usage [16]uint64
}
type gpuAdmission struct {
	Name     string `json:"device"`
	API      uint32 `json:"vulkanApiVersion"`
	Driver   uint32 `json:"driverVersion"`
	DeviceID uint32 `json:"deviceId"`
	Free     uint64 `json:"availableLocalHeapBytes"`
}

func vulkanAdmission() (result gpuAdmission, err error) {
	kernel := syscall.NewLazyDLL("kernel32.dll")
	name, _ := syscall.UTF16PtrFromString("vulkan-1.dll")
	lib, _, e := kernel.NewProc("LoadLibraryExW").Call(uintptr(unsafe.Pointer(name)), 0, 0x800) // SYSTEM32
	if lib == 0 {
		return result, fmt.Errorf("system Vulkan loader: %w", e)
	}
	dll := syscall.DLL{Name: "vulkan-1.dll", Handle: syscall.Handle(lib)}
	defer dll.Release()
	create, err := dll.FindProc("vkCreateInstance")
	if err != nil {
		return result, err
	}
	destroy, err := dll.FindProc("vkDestroyInstance")
	if err != nil {
		return result, err
	}
	devices, err := dll.FindProc("vkEnumeratePhysicalDevices")
	if err != nil {
		return result, err
	}
	props, err := dll.FindProc("vkGetPhysicalDeviceProperties")
	if err != nil {
		return result, err
	}
	extensions, err := dll.FindProc("vkEnumerateDeviceExtensionProperties")
	if err != nil {
		return result, err
	}
	memory, err := dll.FindProc("vkGetPhysicalDeviceMemoryProperties2")
	if err != nil {
		return result, err
	}
	var pins runtime.Pinner
	defer pins.Unpin()
	app := &vkAppInfo{API: 1<<22 | 1<<12}
	pins.Pin(app)
	info := vkInstanceInfo{Type: 1, App: app}
	var instance uintptr
	code, _, _ := create.Call(uintptr(unsafe.Pointer(&info)), 0, uintptr(unsafe.Pointer(&instance)))
	if int32(code) != 0 || instance == 0 {
		return result, errors.New("Vulkan instance creation failed")
	}
	defer destroy.Call(instance, 0)
	var count uint32
	code, _, _ = devices.Call(instance, uintptr(unsafe.Pointer(&count)), 0)
	if int32(code) != 0 || count != 1 {
		return result, errors.New("qualification requires exactly one Vulkan device")
	}
	var device uintptr
	code, _, _ = devices.Call(instance, uintptr(unsafe.Pointer(&count)), uintptr(unsafe.Pointer(&device)))
	if int32(code) != 0 || count != 1 || device == 0 {
		return result, errors.New("device enumeration changed")
	}
	var property struct {
		API, Driver, Vendor, DeviceID, DeviceType uint32
		Name                                      [256]byte
		Remainder                                 [256]uint64
	}
	props.Call(device, uintptr(unsafe.Pointer(&property)))
	result.Name = string(bytes.SplitN(property.Name[:], []byte{0}, 2)[0])
	result.API, result.Driver, result.DeviceID = property.API, property.Driver, property.DeviceID
	if result.Name != "Intel(R) Iris(R) Xe Graphics" || property.Vendor != 0x8086 || property.DeviceType != 1 || result.API != (1<<22|3<<12|264) || result.Driver == 0 {
		return result, errors.New("unexpected Vulkan adapter or API revision")
	}
	var n uint32
	code, _, _ = extensions.Call(device, 0, uintptr(unsafe.Pointer(&n)), 0)
	if int32(code) != 0 || n == 0 || n > 2048 {
		return result, errors.New("invalid Vulkan extension count")
	}
	type ext struct {
		Name    [256]byte
		Version uint32
	}
	entries := make([]ext, n)
	code, _, _ = extensions.Call(device, 0, uintptr(unsafe.Pointer(&n)), uintptr(unsafe.Pointer(&entries[0])))
	if int32(code) != 0 || int(n) > len(entries) {
		return result, errors.New("extension enumeration failed")
	}
	found := false
	for _, x := range entries[:n] {
		if string(bytes.TrimRight(x.Name[:], "\x00")) == "VK_EXT_memory_budget" {
			found = true
			break
		}
	}
	if !found {
		return result, errors.New("VK_EXT_memory_budget unavailable")
	}
	b := &vkBudget{Type: 1000237000}
	pins.Pin(b)
	m := vkMemory{Type: 1000059006, Next: unsafe.Pointer(b)}
	memory.Call(device, uintptr(unsafe.Pointer(&m)))
	if m.HeapCount > 16 || m.TypeCount > 32 {
		return result, errors.New("invalid Vulkan memory properties")
	}
	for _, t := range m.Types[:m.TypeCount] {
		h := t.Heap
		if h >= m.HeapCount || t.Flags&3 != 3 || m.Heaps[h].Flags&1 == 0 || b.Budget[h] > m.Heaps[h].Size || b.Budget[h] <= b.Usage[h] {
			continue
		}
		if free := b.Budget[h] - b.Usage[h]; free > result.Free {
			result.Free = free
		}
	}
	if result.Free < 2<<30 {
		return result, errors.New("less than 2 GiB available on Vulkan UMA heap")
	}
	return result, nil
}
func probeVulkanBudget() error {
	info, err := vulkanAdmission()
	if err != nil {
		return err
	}
	return json.NewEncoder(os.Stdout).Encode(info)
}
func verifyVulkanBudget() error {
	info, err := vulkanAdmission()
	if err != nil {
		return err
	}
	expected, err := strconv.ParseUint(os.Getenv("SIAAS_RC7_VK_DRIVER_VERSION"), 10, 32)
	if err != nil || uint32(expected) != info.Driver {
		return errors.New("Vulkan driver differs from preflight")
	}
	return nil
}
