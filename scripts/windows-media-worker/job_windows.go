//go:build windows && amd64

package main

import (
	"errors"
	"fmt"
	"os"
	"runtime"
	"syscall"
	"time"
	"unsafe"
)

var kernel = syscall.NewLazyDLL("kernel32.dll")

const (
	jobFlags        = 0x4 | 0x8 | 0x200 | 0x2000 // JOB_TIME, ACTIVE_PROCESS, JOB_MEMORY, KILL_ON_JOB_CLOSE
	jobCommitLimit  = 9 << 29                    // 4.5 GiB committed memory
	jobCPUTime      = 100 * 10000000             // 100 seconds, counted in 100 ns units
	jobInfoExtended = 9
)

type basicLimits struct {
	processTime, jobTime         int64
	flags                        uint32
	workingSetMin, workingSetMax uintptr
	activeProcesses              uint32
	affinity                     uintptr
	priority, scheduling         uint32
}

type extendedLimits struct {
	basic                                          basicLimits
	ioCounters                                     [6]uint64
	processMemory, jobMemory, peakProcess, peakJob uintptr
}

type startupInfoEx struct {
	syscall.StartupInfo
	attributes unsafe.Pointer
}

//go:uintptrescapes
func boolCall(name string, args ...uintptr) error {
	ok, _, err := kernel.NewProc(name).Call(args...)
	if ok == 0 {
		return fmt.Errorf("%s: %w", name, err)
	}
	return nil
}

func newJob() (syscall.Handle, error) {
	h, _, err := kernel.NewProc("CreateJobObjectW").Call(0, 0)
	if h == 0 {
		return 0, err
	}
	limits := extendedLimits{basic: basicLimits{flags: jobFlags, activeProcesses: 1, jobTime: jobCPUTime}, jobMemory: jobCommitLimit}
	if err := boolCall("SetInformationJobObject", h, jobInfoExtended, uintptr(unsafe.Pointer(&limits)), unsafe.Sizeof(limits)); err != nil {
		syscall.CloseHandle(syscall.Handle(h))
		return 0, err
	}
	return syscall.Handle(h), nil
}

func readJob(job syscall.Handle) (extendedLimits, error) {
	var info extendedLimits
	err := boolCall("QueryInformationJobObject", uintptr(job), jobInfoExtended, uintptr(unsafe.Pointer(&info)), unsafe.Sizeof(info), 0)
	return info, err
}

func systemWindowsDirectory() (string, error) {
	var root [261]uint16
	n, _, _ := kernel.NewProc("GetSystemWindowsDirectoryW").Call(uintptr(unsafe.Pointer(&root[0])), uintptr(len(root)))
	if n == 0 || n >= uintptr(len(root)) {
		return "", errors.New("Windows directory unavailable")
	}
	return syscall.UTF16ToString(root[:n]), nil
}

// Inherit only the three duplicated standard handles. The generator never owns
// the job handle or the control pipe connecting the worker to its parent.
func launchSuspended(job syscall.Handle, exe, command, cwd string) (syscall.ProcessInformation, error) {
	var pi syscall.ProcessInformation
	nul, err := os.Open(os.DevNull)
	if err != nil {
		return pi, err
	}
	defer nul.Close()
	proc, err := syscall.GetCurrentProcess()
	if err != nil {
		return pi, err
	}
	var handles [3]syscall.Handle
	for i, f := range []*os.File{nul, os.Stdout, os.Stderr} {
		if err := syscall.DuplicateHandle(proc, syscall.Handle(f.Fd()), proc, &handles[i], 0, true, syscall.DUPLICATE_SAME_ACCESS); err != nil {
			return pi, err
		}
		defer syscall.CloseHandle(handles[i])
	}

	var size uintptr
	ok, _, errno := kernel.NewProc("InitializeProcThreadAttributeList").Call(0, 2, 0, uintptr(unsafe.Pointer(&size)))
	if ok != 0 || errno != syscall.ERROR_INSUFFICIENT_BUFFER || size == 0 || size > 65536 {
		return pi, errors.New("attribute list unavailable")
	}
	storage := make([]uintptr, (size+unsafe.Sizeof(size)-1)/unsafe.Sizeof(size))
	list := unsafe.Pointer(&storage[0])
	// Windows retains these addresses while the extended startup information lives.
	var pin runtime.Pinner
	pin.Pin(&storage[0])
	pin.Pin(&job)
	pin.Pin(&handles)
	defer pin.Unpin()
	if err := boolCall("InitializeProcThreadAttributeList", uintptr(list), 2, 0, uintptr(unsafe.Pointer(&size))); err != nil {
		return pi, err
	}
	defer kernel.NewProc("DeleteProcThreadAttributeList").Call(uintptr(list))
	for _, attr := range []struct {
		key  uintptr
		data unsafe.Pointer
		size uintptr
	}{
		{0x2000d, unsafe.Pointer(&job), unsafe.Sizeof(job)},            // JOB_LIST at creation
		{0x20002, unsafe.Pointer(&handles[0]), unsafe.Sizeof(handles)}, // HANDLE_LIST
	} {
		if err := boolCall("UpdateProcThreadAttribute", uintptr(list), 0, attr.key, uintptr(attr.data), attr.size, 0, 0); err != nil {
			return pi, err
		}
	}
	si := startupInfoEx{attributes: list}
	si.Cb = uint32(unsafe.Sizeof(si))
	si.Flags = syscall.STARTF_USESTDHANDLES
	si.StdInput, si.StdOutput, si.StdErr = handles[0], handles[1], handles[2]
	app, err := syscall.UTF16PtrFromString(exe)
	if err != nil {
		return pi, err
	}
	cmd, err := syscall.UTF16PtrFromString(command)
	if err != nil {
		return pi, err
	}
	dir, err := syscall.UTF16PtrFromString(cwd)
	if err != nil {
		return pi, err
	}
	root, err := systemWindowsDirectory()
	if err != nil {
		return pi, err
	}
	var env []uint16
	for _, entry := range []string{"GGML_SCHED_DEBUG=1", "GGML_VK_FORCE_MAX_ALLOCATION_SIZE=536870912", "SystemRoot=" + root, "TEMP=" + cwd, "TMP=" + cwd} {
		encoded, err := syscall.UTF16FromString(entry)
		if err != nil {
			return pi, err
		}
		env = append(env, encoded...)
	}
	env = append(env, 0)
	const createSuspended = 0x4
	const extendedStartup = 0x80000
	const createNoWindow = 0x08000000
	err = syscall.CreateProcess(app, cmd, nil, nil, true, extendedStartup|syscall.CREATE_UNICODE_ENVIRONMENT|createSuspended|createNoWindow, &env[0], dir, &si.StartupInfo, &pi)
	if err != nil {
		return pi, errLaunch
	}
	return pi, nil
}

func supervise(job syscall.Handle, pi syscall.ProcessInformation, cancel <-chan struct{}, deadline time.Time) error {
	var member int32
	if err := boolCall("IsProcessInJob", uintptr(pi.Process), uintptr(job), uintptr(unsafe.Pointer(&member))); err != nil || member == 0 {
		return errors.New("job membership unavailable")
	}
	info, err := readJob(job)
	if err != nil || info.basic.flags != jobFlags || info.basic.jobTime != jobCPUTime || info.basic.activeProcesses != 1 || info.jobMemory != jobCommitLimit {
		return errors.New("job limits unavailable")
	}
	check := func() error {
		select {
		case <-cancel:
			return errors.New("controller closed")
		default:
		}
		if !time.Now().Before(deadline) {
			return errors.New("wall limit reached")
		}
		return nil
	}
	if err := check(); err != nil {
		return err
	}
	count, _, _ := kernel.NewProc("ResumeThread").Call(uintptr(pi.Thread))
	if uint32(count) != 1 {
		return errors.New("resume failed")
	}
	for {
		if err := check(); err != nil {
			return err
		}
		event, err := syscall.WaitForSingleObject(pi.Process, 50)
		if err != nil {
			return err
		}
		switch event {
		case syscall.WAIT_TIMEOUT:
			continue
		case syscall.WAIT_OBJECT_0:
			var status uint32
			if err := syscall.GetExitCodeProcess(pi.Process, &status); err != nil {
				return errors.New("process accounting failed")
			}
			if status != 0 {
				return backendFailure(status)
			}
			return check()
		default:
			return errors.New("unexpected wait status")
		}
	}
}
