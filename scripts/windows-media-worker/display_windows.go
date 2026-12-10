//go:build windows && amd64

package main

import (
	"strings"
	"syscall"
	"unsafe"
)

// Match present PnP display devices and read their installed driver key.
// Multiple matching adapters or an unreadable version cannot qualify.
func windowsDriverVersion() string {
	name, _ := syscall.UTF16PtrFromString("setupapi.dll")
	handle, _, _ := syscall.NewLazyDLL("kernel32.dll").NewProc("LoadLibraryExW").Call(uintptr(unsafe.Pointer(name)), 0, 0x800)
	if handle == 0 {
		return ""
	}
	dll := syscall.DLL{Handle: syscall.Handle(handle)}
	defer dll.Release()
	list, e := dll.FindProc("SetupDiGetClassDevsW")
	if e != nil {
		return ""
	}
	destroy, e := dll.FindProc("SetupDiDestroyDeviceInfoList")
	if e != nil {
		return ""
	}
	enum, e := dll.FindProc("SetupDiEnumDeviceInfo")
	if e != nil {
		return ""
	}
	id, e := dll.FindProc("SetupDiGetDeviceInstanceIdW")
	if e != nil {
		return ""
	}
	open, e := dll.FindProc("SetupDiOpenDevRegKey")
	if e != nil {
		return ""
	}
	class := syscall.GUID{Data1: 0x4d36e968, Data2: 0xe325, Data3: 0x11ce, Data4: [8]byte{0xbf, 0xc1, 8, 0, 0x2b, 0xe1, 3, 0x18}}
	set, _, _ := list.Call(uintptr(unsafe.Pointer(&class)), 0, 0, 2) // DIGCF_PRESENT
	if set == ^uintptr(0) {
		return ""
	}
	defer destroy.Call(set)
	version := ""
	for i := 0; i < 64; i++ {
		var d struct {
			Size     uint32
			Class    syscall.GUID
			DevInst  uint32
			Reserved uintptr
		}
		d.Size = uint32(unsafe.Sizeof(d))
		ok, _, last := enum.Call(set, uintptr(i), uintptr(unsafe.Pointer(&d)))
		if ok == 0 {
			if last == syscall.Errno(259) {
				return version
			}
			return ""
		}
		var instance [256]uint16
		ok, _, _ = id.Call(set, uintptr(unsafe.Pointer(&d)), uintptr(unsafe.Pointer(&instance[0])), uintptr(len(instance)), 0)
		if ok == 0 {
			return ""
		}
		if !strings.HasPrefix(strings.ToUpper(syscall.UTF16ToString(instance[:])), `PCI\VEN_8086&DEV_A7A1&`) {
			continue
		}
		if version != "" {
			return ""
		}
		key, _, _ := open.Call(set, uintptr(unsafe.Pointer(&d)), 1, 0, 2, syscall.KEY_QUERY_VALUE) // global DIREG_DRV
		if key == ^uintptr(0) {
			return ""
		}
		var buf [64]uint16
		size := uint32(unsafe.Sizeof(buf))
		var kind uint32
		field, _ := syscall.UTF16PtrFromString("DriverVersion")
		err := syscall.RegQueryValueEx(syscall.Handle(key), field, nil, &kind, (*byte)(unsafe.Pointer(&buf[0])), &size)
		syscall.RegCloseKey(syscall.Handle(key))
		if err != nil || kind != syscall.REG_SZ || size < 4 || size > uint32(unsafe.Sizeof(buf)) || size%2 != 0 {
			return ""
		}
		version = syscall.UTF16ToString(buf[:size/2])
		if len(version) > 32 || strings.Trim(version, "0123456789.") != "" || version == "" {
			return ""
		}
	}
	return ""
}
