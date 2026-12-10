//go:build windows && amd64

// Fixture-only controller. Build beside the unchanged reviewed job_windows.go.
package main

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"syscall"
	"time"
)

var candidateSHA string // set at link time after hashing the video-only PE
var errLaunch = errors.New("launch failed")

type backendFailure uint32

func (e backendFailure) Error() string { return fmt.Sprintf("fixture exit %d", uint32(e)) }

func run() error {
	modes := map[string]int{"single": 71, "total": 71, "reuse": 0, "output-limit": 73, "foreign": 72, "frames": 0, "device": 0, "wait": 0, "deadline": 0, "denied": 74}
	if len(os.Args) != 3 {
		return errors.New("expected candidate and fixture name")
	}
	mode := os.Args[2]
	expected, ok := modes[mode]
	if !ok {
		return errors.New("unknown fixture")
	}
	path, err := filepath.Abs(os.Args[1])
	if err != nil {
		return err
	}
	name, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		return err
	}
	// Keep the hashed executable locked against replacement through process exit.
	h, err := syscall.CreateFile(name, syscall.GENERIC_READ, syscall.FILE_SHARE_READ, nil, syscall.OPEN_EXISTING, 0, 0)
	if err != nil {
		return err
	}
	f := os.NewFile(uintptr(h), "candidate")
	defer f.Close()
	sum := sha256.New()
	if _, err = io.Copy(sum, f); err != nil {
		return err
	}
	if len(candidateSHA) != 64 || hex.EncodeToString(sum.Sum(nil)) != candidateSHA {
		return errors.New("candidate identity mismatch")
	}
	dir, err := os.Getwd()
	if err != nil {
		return err
	}
	entries, err := os.ReadDir(dir)
	if err != nil || len(entries) != 0 {
		return errors.New("empty private staging required")
	}
	job, err := newJob()
	if err != nil {
		return err
	}
	defer syscall.CloseHandle(job)
	arg := "--fixture-" + mode
	if mode == "denied" {
		arg = "--bounded-wan-job"
	}
	if mode == "deadline" {
		arg = "--fixture-wait"
	}
	pi, err := launchSuspended(job, path, syscall.EscapeArg(path)+" "+arg, dir)
	if err != nil {
		return err
	}
	defer syscall.CloseHandle(pi.Thread)
	defer syscall.CloseHandle(pi.Process)
	cancel := make(chan struct{})
	done := make(chan struct{})
	defer close(done)
	deadline := time.Now().Add(20 * time.Second)
	if mode == "deadline" {
		deadline = time.Now().Add(3 * time.Second)
	}
	if mode == "wait" {
		go func() {
			for {
				select {
				case <-done:
					return
				case <-time.After(20 * time.Millisecond):
					data, e := os.ReadFile(filepath.Join(dir, "started"))
					if e == nil && string(data) == strconv.FormatUint(uint64(pi.ProcessId), 10) {
						close(cancel)
						return
					}
				}
			}
		}()
	}
	err = supervise(job, pi, cancel, deadline)
	if mode == "wait" || mode == "deadline" {
		marker, e := os.ReadFile(filepath.Join(dir, "started"))
		reason := "controller closed"
		if mode == "deadline" {
			reason = "wall limit reached"
		}
		if err == nil || err.Error() != reason || e != nil || string(marker) != strconv.FormatUint(uint64(pi.ProcessId), 10) {
			return errors.New("missing synchronized interruption")
		}
		if e = boolCall("TerminateJobObject", uintptr(job), 1); e != nil {
			return e
		}
		if event, e := syscall.WaitForSingleObject(pi.Process, 5000); e != nil || event != syscall.WAIT_OBJECT_0 {
			return errors.New("process did not exit")
		}
	} else if expected == 0 {
		if err != nil {
			return err
		}
	} else {
		var exit backendFailure
		if !errors.As(err, &exit) || int(exit) != expected {
			return errors.New("unexpected fixture exit")
		}
	}
	info, e := readJob(job)
	if e != nil || info.peakJob == 0 || info.peakJob > jobCommitLimit {
		return errors.New("invalid job receipt")
	}
	fmt.Printf("fixture=%s PASS peakJobBytes=%d\n", mode, info.peakJob)
	return nil
}
func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "video fixture failed:", err)
		os.Exit(1)
	}
}
