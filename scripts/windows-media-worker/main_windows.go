//go:build windows && amd64

// The caller stages pinned SDXS inputs in an owned private directory, bounds
// both log pipes and holds stdin open until completion or cancellation.
package main

import (
	"bytes"
	"errors"
	"fmt"
	"image/png"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
)

func verifyPNG(path string) error {
	const maxSize = 4 << 20
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() <= 0 || info.Size() > maxSize {
		return errors.New("invalid output file")
	}
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	opened, err := f.Stat()
	if err != nil || !os.SameFile(opened, info) {
		return errors.New("output file changed")
	}
	data, err := io.ReadAll(io.LimitReader(f, maxSize+1))
	if err != nil || int64(len(data)) != info.Size() {
		return errors.New("output size changed")
	}
	config, err := png.DecodeConfig(bytes.NewReader(data))
	if err != nil || config.Width != 256 || config.Height != 256 {
		return errors.New("invalid PNG dimensions")
	}
	stream := bytes.NewReader(data)
	if _, err := png.Decode(stream); err != nil || stream.Len() != 0 {
		return errors.New("invalid PNG data")
	}
	return nil
}

func seedArg(args []string) (string, error) {
	if len(args) != 1 {
		return "", errors.New("one decimal seed required")
	}
	n, err := strconv.ParseUint(args[0], 10, 31)
	if err != nil || args[0] != strconv.FormatUint(n, 10) {
		return "", errors.New("invalid seed")
	}
	return args[0], nil
}

func checkDriverEnvironment() error {
	for _, entry := range os.Environ() {
		key, value, _ := strings.Cut(entry, "=")
		key = strings.ToUpper(key)
		if key == "GGML_SCHED_DEBUG" && value == "1" {
			continue
		}
		if strings.HasPrefix(key, "VK_") || strings.HasPrefix(key, "GGML_") || strings.HasPrefix(key, "VULKAN_") {
			return errors.New("driver overrides must be cleared for qualification")
		}
	}
	return nil
}

type backendFailure uint32

func (e backendFailure) Error() string { return fmt.Sprintf("backend exit %d", uint32(e)) }

var (
	errLaunch      = errors.New("native process creation failed")
	errContainment = errors.New("job containment failed")
	errAdmission   = errors.New("Vulkan admission failed")
	errDecode      = errors.New("invalid PNG data")
)

func run() error {
	// Release the job even if a native driver blocks a supervising thread.
	timer := time.AfterFunc(90*time.Second, func() { os.Exit(124) })
	defer timer.Stop()
	if err := checkDriverEnvironment(); err != nil {
		return err
	}
	if len(os.Args) == 2 && os.Args[1] == "--probe" {
		return probeVulkanBudget()
	}
	start := time.Now()
	seed, err := seedArg(os.Args[1:])
	if err != nil {
		return err
	}
	kind, err := syscall.GetFileType(syscall.Handle(os.Stdin.Fd()))
	if err != nil || kind != syscall.FILE_TYPE_PIPE {
		return errors.New("controller pipe required")
	}
	cancel := make(chan struct{})
	go func() {
		var b [1]byte
		os.Stdin.Read(b[:])
		close(cancel)
		// Allow normal job termination and handle closure first.
		time.Sleep(250 * time.Millisecond)
		os.Exit(16)
	}()
	dir, err := os.Getwd()
	if err != nil {
		return err
	}
	exe := filepath.Join(dir, "sd-cli.exe")
	for _, name := range []string{exe, "model.gguf", "prompt.txt"} {
		file, err := os.Lstat(name)
		if err != nil || !file.Mode().IsRegular() {
			return errors.New("missing staged input")
		}
	}
	if _, err := os.Lstat("result.png"); !errors.Is(err, os.ErrNotExist) {
		return errors.New("output already exists")
	}
	job, err := newJob()
	if err != nil {
		return errContainment
	}
	defer syscall.CloseHandle(job)
	if err := verifyVulkanBudget(); err != nil {
		return errAdmission
	}
	command := syscall.EscapeArg(exe) + " -v -m model.gguf --prompt-file prompt.txt --steps 1 --cfg-scale 1 --backend Vulkan0 --params-backend Vulkan0 --auto-fit off --max-vram Vulkan0=1.5 --disable-image-metadata -t 1 -W 256 -H 256 --seed " + seed + " -o result.png"
	pi, err := launchSuspended(job, exe, command, dir)
	if err != nil {
		if errors.Is(err, errLaunch) {
			return err
		}
		return errContainment
	}
	defer syscall.CloseHandle(pi.Process)
	defer syscall.CloseHandle(pi.Thread)
	if err := supervise(job, pi, cancel, start.Add(90*time.Second)); err != nil {
		if stopErr := boolCall("TerminateJobObject", uintptr(job), 1); stopErr == nil {
			syscall.WaitForSingleObject(pi.Process, 5000)
		}
		return err
	}
	info, err := readJob(job)
	if err != nil || info.peakJob == 0 || info.peakJob > jobCommitLimit {
		return errors.New("invalid peak job commit")
	}
	if err := verifyPNG("result.png"); err != nil {
		return errDecode
	}
	select {
	case <-cancel:
		return errors.New("controller closed")
	default:
	}
	fmt.Printf("\nSIAAS_WORKER_METRICS {\"peakJobCommitBytes\":%d,\"wallMs\":%d,\"width\":256,\"height\":256}\n", info.peakJob, time.Since(start).Milliseconds())
	return nil
}

func exitDiagnostic(err error) (int, string) {
	var backend backendFailure
	if errors.As(err, &backend) {
		return 14, backend.Error()
	}
	switch err.Error() {
	case errAdmission.Error():
		return 11, "Vulkan admission failed"
	case errContainment.Error(), "job membership unavailable", "job limits unavailable":
		return 12, "job containment failed"
	case errLaunch.Error(), "resume failed":
		return 13, "native process creation failed"
	case "wall limit reached":
		return 124, "wall limit reached"
	case "controller closed":
		return 16, "controller closed"
	case errDecode.Error():
		return 17, "invalid PNG data"
	default:
		return 1, "worker failed"
	}
}

func main() {
	if err := run(); err != nil {
		code, diagnostic := exitDiagnostic(err)
		fmt.Fprintln(os.Stderr, "SIAAS worker:", diagnostic)
		os.Exit(code)
	}
}
