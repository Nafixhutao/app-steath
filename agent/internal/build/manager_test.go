package build

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"stealth/agent/internal/exec"
)

// fakeExecutor stands in for git and docker so the Manager can be tested
// without touching the host.
type fakeExecutor struct {
	mu       sync.Mutex
	commands []string
	dirs     []string
	stream   func(ctx context.Context, options exec.Options, onLine func(string)) error
	output   func(ctx context.Context, options exec.Options) (string, error)
	// noDockerfile makes the fake checkout look like a repository without one,
	// so the zero-config path is exercised. files are extra checked out files.
	noDockerfile bool
	files        map[string]string
}

func (f *fakeExecutor) Stream(
	ctx context.Context,
	options exec.Options,
	onLine func(string),
) error {
	f.record(options)
	f.prepareCheckout(options)

	if f.stream != nil {
		return f.stream(ctx, options, onLine)
	}

	onLine(options.Name + " ran")
	return nil
}

// prepareCheckout stands in for the clone by creating the checked out tree the
// Manager later inspects for the Dockerfile.
func (f *fakeExecutor) prepareCheckout(options exec.Options) {
	if options.Name != "git" || len(options.Args) < 2 || options.Args[0] != "clone" {
		return
	}

	checkout := options.Args[len(options.Args)-1]
	_ = os.MkdirAll(checkout, 0o750)
	if !f.noDockerfile {
		_ = os.WriteFile(filepath.Join(checkout, "Dockerfile"), []byte("FROM busybox\n"), 0o600)
	}
	for relative, contents := range f.files {
		path := filepath.Join(checkout, filepath.FromSlash(relative))
		_ = os.MkdirAll(filepath.Dir(path), 0o750)
		_ = os.WriteFile(path, []byte(contents), 0o600)
	}
}

func (f *fakeExecutor) Output(ctx context.Context, options exec.Options) (string, error) {
	f.record(options)

	if f.output != nil {
		return f.output(ctx, options)
	}

	return "deadbeef\n", nil
}

func (f *fakeExecutor) OutputToFile(ctx context.Context, options exec.Options, path string) error {
	f.record(options)

	return os.WriteFile(path, []byte("backup-bytes"), 0o600)
}

func (f *fakeExecutor) RunFile(ctx context.Context, options exec.Options, path string) error {
	f.record(options)

	return nil
}

func (f *fakeExecutor) record(options exec.Options) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.commands = append(f.commands, options.Name+" "+strings.Join(options.Args, " "))
	f.dirs = append(f.dirs, options.Dir)
}

func (f *fakeExecutor) recordedDirs() []string {
	f.mu.Lock()
	defer f.mu.Unlock()

	return append([]string(nil), f.dirs...)
}

func (f *fakeExecutor) recorded() []string {
	f.mu.Lock()
	defer f.mu.Unlock()

	return append([]string(nil), f.commands...)
}

func newRequest() Request {
	return Request{
		BuildID:        "deployment-1",
		RepoURL:        "https://example.test/repo.git",
		Branch:         "main",
		DockerfilePath: "Dockerfile",
		ImageTag:       "stealth/service:deployment-1",
	}
}

// waitForStatus polls until the Build reaches the wanted status or the deadline
// passes, so the test never depends on a fixed sleep.
func waitForStatus(t *testing.T, manager *Manager, buildID string, want Status) Snapshot {
	t.Helper()

	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		snapshot, err := manager.Get(buildID)
		if err != nil {
			t.Fatalf("get build: %v", err)
		}
		if snapshot.Status == want {
			return snapshot
		}
		time.Sleep(5 * time.Millisecond)
	}

	snapshot, _ := manager.Get(buildID)
	t.Fatalf("build did not reach %q, last status %q", want, snapshot.Status)
	return Snapshot{}
}

func TestStartBuildClonesAndBuildsWithBuildKit(t *testing.T) {
	manager := NewManager(t.TempDir(), &fakeExecutor{})

	snapshot, err := manager.Start(context.Background(), newRequest())
	if err != nil {
		t.Fatalf("start build: %v", err)
	}
	if snapshot.Status != StatusRunning {
		t.Fatalf("expected a running build, got %q", snapshot.Status)
	}

	finished := waitForStatus(t, manager, "deployment-1", StatusSucceeded)
	if finished.ImageRef != "stealth/service:deployment-1" {
		t.Fatalf("expected the image tag as reference, got %q", finished.ImageRef)
	}
	if finished.CommitSHA != "deadbeef" {
		t.Fatalf("expected the checked out commit, got %q", finished.CommitSHA)
	}
	if finished.FinishedAt == nil {
		t.Fatal("expected a finish time")
	}

	executor := manager.executor.(*fakeExecutor)
	commands := executor.recorded()
	if len(commands) != 4 {
		t.Fatalf("expected clone, rev-parse, image lookup, and build, got %v", commands)
	}
	if !strings.HasPrefix(commands[0], "git clone --depth 1 --single-branch --branch main") {
		t.Fatalf("expected a shallow single-branch clone, got %q", commands[0])
	}
	if !strings.HasPrefix(commands[1], "git rev-parse HEAD") {
		t.Fatalf("expected the commit to be read, got %q", commands[1])
	}
	if !strings.HasPrefix(commands[2], "docker images") {
		t.Fatalf("expected the previous image to be looked up, got %q", commands[2])
	}
	if !strings.HasPrefix(commands[3], "docker build --progress=plain") {
		t.Fatalf("expected a BuildKit build, got %q", commands[3])
	}

	events, done, err := manager.EventsSince("deployment-1", 0)
	if err != nil {
		t.Fatalf("read events: %v", err)
	}
	if !done {
		t.Fatal("expected a finished build to report done")
	}
	if len(events) == 0 {
		t.Fatal("expected build log events")
	}
	for index, event := range events {
		if event.Sequence != index+1 {
			t.Fatalf("expected sequential numbering, got %d at position %d", event.Sequence, index)
		}
	}

	// A cursor replays only what the caller has not seen.
	replayed, _, err := manager.EventsSince("deployment-1", len(events)-1)
	if err != nil {
		t.Fatalf("read events after cursor: %v", err)
	}
	if len(replayed) != 1 || replayed[0].Sequence != len(events) {
		t.Fatalf("expected only the last event, got %v", replayed)
	}
}

func TestStartBuildReusesThePreviousImageAsCache(t *testing.T) {
	executor := &fakeExecutor{
		output: func(_ context.Context, options exec.Options) (string, error) {
			if options.Name == "docker" && len(options.Args) > 0 && options.Args[0] == "images" {
				return "stealth/service:deployment-0\n", nil
			}
			return "deadbeef\n", nil
		},
	}
	manager := NewManager(t.TempDir(), executor)

	if _, err := manager.Start(context.Background(), newRequest()); err != nil {
		t.Fatalf("start build: %v", err)
	}
	waitForStatus(t, manager, "deployment-1", StatusSucceeded)

	var buildCommand string
	for _, command := range executor.recorded() {
		if strings.HasPrefix(command, "docker build ") {
			buildCommand = command
		}
	}
	if !strings.Contains(buildCommand, "--cache-from stealth/service:deployment-0") {
		t.Fatalf("expected the previous image as cache, got %q", buildCommand)
	}
	if !strings.Contains(buildCommand, "BUILDKIT_INLINE_CACHE=1") {
		t.Fatalf("expected the next build to write inline cache, got %q", buildCommand)
	}
}

func TestStartBuildIsIdempotentForTheSameDeployment(t *testing.T) {
	executor := &fakeExecutor{}
	manager := NewManager(t.TempDir(), executor)

	if _, err := manager.Start(context.Background(), newRequest()); err != nil {
		t.Fatalf("start build: %v", err)
	}
	waitForStatus(t, manager, "deployment-1", StatusSucceeded)

	if _, err := manager.Start(context.Background(), newRequest()); err != nil {
		t.Fatalf("start build again: %v", err)
	}

	if commands := executor.recorded(); len(commands) != 4 {
		t.Fatalf("expected the second request to reuse the build, got %v", commands)
	}
}

func TestStartBuildRejectsIncompleteRequests(t *testing.T) {
	manager := NewManager(t.TempDir(), &fakeExecutor{})

	cases := map[string]func(*Request){
		"missing build id":   func(r *Request) { r.BuildID = "" },
		"missing repo url":   func(r *Request) { r.RepoURL = "" },
		"missing branch":     func(r *Request) { r.Branch = "" },
		"missing dockerfile": func(r *Request) { r.DockerfilePath = "" },
		"missing image tag":  func(r *Request) { r.ImageTag = "" },
	}

	for name, mutate := range cases {
		request := newRequest()
		mutate(&request)

		if _, err := manager.Start(context.Background(), request); !errors.Is(err, ErrInvalidRequest) {
			t.Fatalf("%s: expected an invalid request error, got %v", name, err)
		}
	}
}

func TestBuildFailureKeepsTheErrorAndLog(t *testing.T) {
	executor := &fakeExecutor{
		stream: func(ctx context.Context, options exec.Options, onLine func(string)) error {
			if options.Name == "docker" {
				onLine("error: failed to solve: process did not complete successfully")
				return errors.New("exit status 1")
			}
			onLine("cloned")
			return nil
		},
	}
	manager := NewManager(t.TempDir(), executor)

	if _, err := manager.Start(context.Background(), newRequest()); err != nil {
		t.Fatalf("start build: %v", err)
	}

	failed := waitForStatus(t, manager, "deployment-1", StatusFailed)
	if !strings.Contains(failed.Error, "Build failed") {
		t.Fatalf("expected a build failure message, got %q", failed.Error)
	}
	if failed.ImageRef != "" {
		t.Fatalf("a failed build must not report an image, got %q", failed.ImageRef)
	}

	events, _, err := manager.EventsSince("deployment-1", 0)
	if err != nil {
		t.Fatalf("read events: %v", err)
	}
	var messages []string
	for _, event := range events {
		messages = append(messages, event.Message)
	}
	joined := strings.Join(messages, "\n")
	if !strings.Contains(joined, "failed to solve") {
		t.Fatalf("expected the builder output in the log, got %q", joined)
	}
	if !strings.Contains(joined, "Build failed") {
		t.Fatalf("expected the failure reason in the log, got %q", joined)
	}
}

func TestCancelBuildStopsARunningBuild(t *testing.T) {
	started := make(chan struct{})
	executor := &fakeExecutor{
		stream: func(ctx context.Context, options exec.Options, onLine func(string)) error {
			if options.Name == "git" {
				onLine("cloned")
				return nil
			}
			close(started)
			<-ctx.Done()
			return ctx.Err()
		},
	}
	manager := NewManager(t.TempDir(), executor)

	if _, err := manager.Start(context.Background(), newRequest()); err != nil {
		t.Fatalf("start build: %v", err)
	}
	<-started

	if _, err := manager.Cancel("deployment-1"); err != nil {
		t.Fatalf("cancel build: %v", err)
	}

	cancelled := waitForStatus(t, manager, "deployment-1", StatusCancelled)
	if cancelled.Error != "" {
		t.Fatalf("a cancelled build must not carry an error, got %q", cancelled.Error)
	}
}

func TestCancelKeepsTheStatusOfAFinishedBuild(t *testing.T) {
	manager := NewManager(t.TempDir(), &fakeExecutor{})

	if _, err := manager.Start(context.Background(), newRequest()); err != nil {
		t.Fatalf("start build: %v", err)
	}
	waitForStatus(t, manager, "deployment-1", StatusSucceeded)

	snapshot, err := manager.Cancel("deployment-1")
	if err != nil {
		t.Fatalf("cancel build: %v", err)
	}
	if snapshot.Status != StatusSucceeded {
		t.Fatalf("expected the finished status to survive, got %q", snapshot.Status)
	}
}

// A redeploy pins the Build to the commit the previous Deployment built, so the
// same code is rebuilt even after the branch moved on.
func TestStartBuildChecksOutAPinnedCommit(t *testing.T) {
	const pinned = "1111111111111111111111111111111111111111"

	headReads := 0
	executor := &fakeExecutor{
		output: func(ctx context.Context, options exec.Options) (string, error) {
			if options.Name == "git" && len(options.Args) > 0 && options.Args[0] == "rev-parse" {
				headReads++
				if headReads == 1 {
					// The branch tip, which is not the commit that was asked for.
					return "2222222222222222222222222222222222222222\n", nil
				}
				return pinned + "\n", nil
			}

			return "deadbeef\n", nil
		},
	}
	manager := NewManager(t.TempDir(), executor)

	request := newRequest()
	request.CommitSHA = pinned

	if _, err := manager.Start(context.Background(), request); err != nil {
		t.Fatalf("start build: %v", err)
	}

	finished := waitForStatus(t, manager, "deployment-1", StatusSucceeded)
	if finished.CommitSHA != pinned {
		t.Fatalf("expected the pinned commit to be recorded, got %q", finished.CommitSHA)
	}

	commands := executor.recorded()
	wantFetch := "git fetch --depth 1 origin " + pinned
	wantCheckout := "git checkout " + pinned
	var sawFetch, sawCheckout bool
	for _, command := range commands {
		if command == wantFetch {
			sawFetch = true
		}
		if command == wantCheckout {
			sawCheckout = true
		}
	}
	if !sawFetch {
		t.Fatalf("expected the pinned commit to be fetched, got %v", commands)
	}
	if !sawCheckout {
		t.Fatalf("expected the pinned commit to be checked out, got %v", commands)
	}

	// The log has to explain the pin, so a failed redeploy is diagnosable.
	events, _, err := manager.EventsSince("deployment-1", 0)
	if err != nil {
		t.Fatalf("read events: %v", err)
	}
	var messages []string
	for _, event := range events {
		messages = append(messages, event.Message)
	}
	joined := strings.Join(messages, "\n")
	if !strings.Contains(joined, "Fetching commit "+pinned) {
		t.Fatalf("expected the fetch to be logged, got %q", joined)
	}
}

// A Build that already checked out the requested commit must not fetch it again,
// because the shallow clone already has it.
func TestStartBuildSkipsTheFetchWhenTheTipIsThePinnedCommit(t *testing.T) {
	const pinned = "1111111111111111111111111111111111111111"

	executor := &fakeExecutor{
		output: func(ctx context.Context, options exec.Options) (string, error) {
			if options.Name == "git" && len(options.Args) > 0 && options.Args[0] == "rev-parse" {
				return pinned + "\n", nil
			}

			return "deadbeef\n", nil
		},
	}
	manager := NewManager(t.TempDir(), executor)

	request := newRequest()
	request.CommitSHA = pinned

	if _, err := manager.Start(context.Background(), request); err != nil {
		t.Fatalf("start build: %v", err)
	}

	finished := waitForStatus(t, manager, "deployment-1", StatusSucceeded)
	if finished.CommitSHA != pinned {
		t.Fatalf("expected the checked out commit, got %q", finished.CommitSHA)
	}

	for _, command := range executor.recorded() {
		if strings.HasPrefix(command, "git fetch") || strings.HasPrefix(command, "git checkout") {
			t.Fatalf("expected no fetch or checkout for the tip, got %q", command)
		}
	}
}

// Some git servers refuse `fetch <sha>`, so the branch is fetched instead and the
// pinned commit is resolved from the objects it brought along.
func TestStartBuildFallsBackToTheBranchWhenTheCommitCannotBeFetched(t *testing.T) {
	const pinned = "1111111111111111111111111111111111111111"

	headReads := 0
	executor := &fakeExecutor{
		stream: func(ctx context.Context, options exec.Options, onLine func(string)) error {
			if options.Name == "git" && len(options.Args) > 4 && options.Args[0] == "fetch" && options.Args[4] == pinned {
				return errors.New("Server does not allow request for unadvertised object")
			}
			onLine(options.Name + " ran")
			return nil
		},
		output: func(ctx context.Context, options exec.Options) (string, error) {
			if options.Name == "git" && len(options.Args) > 0 && options.Args[0] == "rev-parse" {
				headReads++
				if headReads == 1 {
					return "2222222222222222222222222222222222222222\n", nil
				}
				return pinned + "\n", nil
			}

			return "deadbeef\n", nil
		},
	}
	manager := NewManager(t.TempDir(), executor)

	request := newRequest()
	request.CommitSHA = pinned

	if _, err := manager.Start(context.Background(), request); err != nil {
		t.Fatalf("start build: %v", err)
	}

	finished := waitForStatus(t, manager, "deployment-1", StatusSucceeded)
	if finished.CommitSHA != pinned {
		t.Fatalf("expected the pinned commit to be recorded, got %q", finished.CommitSHA)
	}

	var sawBranchFetch, sawCheckout bool
	for _, command := range executor.recorded() {
		if command == "git fetch --depth 1 origin main" {
			sawBranchFetch = true
		}
		if command == "git checkout "+pinned {
			sawCheckout = true
		}
	}
	if !sawBranchFetch {
		t.Fatalf("expected a fallback branch fetch, got %v", executor.recorded())
	}
	if !sawCheckout {
		t.Fatalf("expected the pinned commit to be checked out, got %v", executor.recorded())
	}
}

// An unknown commit fails the Build with a message the dashboard can show,
// instead of silently building the branch tip.
func TestStartBuildFailsWhenThePinnedCommitIsUnavailable(t *testing.T) {
	const pinned = "1111111111111111111111111111111111111111"

	executor := &fakeExecutor{
		stream: func(ctx context.Context, options exec.Options, onLine func(string)) error {
			if options.Name == "git" && len(options.Args) > 1 && options.Args[0] == "fetch" {
				return errors.New("fatal: couldn't find remote ref")
			}
			onLine(options.Name + " ran")
			return nil
		},
		output: func(ctx context.Context, options exec.Options) (string, error) {
			return "2222222222222222222222222222222222222222\n", nil
		},
	}
	manager := NewManager(t.TempDir(), executor)

	request := newRequest()
	request.CommitSHA = pinned

	if _, err := manager.Start(context.Background(), request); err != nil {
		t.Fatalf("start build: %v", err)
	}

	failed := waitForStatus(t, manager, "deployment-1", StatusFailed)
	if !strings.Contains(failed.Error, pinned) {
		t.Fatalf("expected the pinned commit in the error, got %q", failed.Error)
	}
	if failed.ImageRef != "" {
		t.Fatalf("a failed build must not report an image, got %q", failed.ImageRef)
	}
}

func TestUnknownBuildIsReported(t *testing.T) {
	manager := NewManager(t.TempDir(), &fakeExecutor{})

	if _, err := manager.Get("nope"); !errors.Is(err, ErrUnknownBuild) {
		t.Fatalf("expected an unknown build error, got %v", err)
	}
	if _, err := manager.Cancel("nope"); !errors.Is(err, ErrUnknownBuild) {
		t.Fatalf("expected an unknown build error, got %v", err)
	}
	if _, _, err := manager.EventsSince("nope", 0); !errors.Is(err, ErrUnknownBuild) {
		t.Fatalf("expected an unknown build error, got %v", err)
	}
}

func TestNormalizeRepoRequestTurnsGitHubPageURLsIntoCloneURLs(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name       string
		rawURL     string
		branch     string
		wantURL    string
		wantBranch string
		wantRoot   string
	}{
		{
			name:       "tree URL with a subfolder names the branch and the project root",
			rawURL:     "https://github.com/designmodo/html-website-templates/tree/master/Horizontal%20Scroll%20One%20Page%20Template%20Website",
			branch:     "main",
			wantURL:    "https://github.com/designmodo/html-website-templates.git",
			wantBranch: "master",
			wantRoot:   "Horizontal Scroll One Page Template Website",
		},
		{
			name:       "tree URL on the repository root has no project root",
			rawURL:     "https://github.com/octocat/Hello-World/tree/main",
			branch:     "main",
			wantURL:    "https://github.com/octocat/Hello-World.git",
			wantBranch: "main",
		},
		{
			name:       "blob URL on the root",
			rawURL:     "https://github.com/octocat/Hello-World/blob/main/README",
			branch:     "main",
			wantURL:    "https://github.com/octocat/Hello-World.git",
			wantBranch: "main",
		},
		{
			name:       "a clone URL is left alone",
			rawURL:     "https://github.com/octocat/Hello-World.git",
			branch:     "main",
			wantURL:    "https://github.com/octocat/Hello-World.git",
			wantBranch: "main",
		},
		{
			name:       "a non-GitHub URL is left alone",
			rawURL:     "https://gitlab.com/octocat/hello/-/tree/main",
			branch:     "main",
			wantURL:    "https://gitlab.com/octocat/hello/-/tree/main",
			wantBranch: "main",
		},
	}

	for _, testCase := range cases {
		t.Run(testCase.name, func(t *testing.T) {
			t.Parallel()
			gotURL, gotBranch, gotRoot := normalizeRepoRequest(testCase.rawURL, testCase.branch)
			if gotURL != testCase.wantURL || gotBranch != testCase.wantBranch || gotRoot != testCase.wantRoot {
				t.Fatalf("normalizeRepoRequest(%q) = (%q, %q, %q), want (%q, %q, %q)",
					testCase.rawURL, gotURL, gotBranch, gotRoot,
					testCase.wantURL, testCase.wantBranch, testCase.wantRoot)
			}
		})
	}
}

func TestResolveBuildSourceRejectsAMissingCustomDockerfile(t *testing.T) {
	t.Parallel()

	manager := NewManager(t.TempDir(), nil)
	state := &buildState{
		request: Request{DockerfilePath: "deploy/Dockerfile", ContainerPort: 8080},
		status:  StatusRunning,
	}

	_, _, failure := manager.resolveBuildSource(state, t.TempDir(), t.TempDir(), "")
	if !strings.Contains(failure, "Dockerfile not found") {
		t.Fatalf("expected a missing Dockerfile failure, got %q", failure)
	}
}

func TestResolveBuildSourceUsesACustomDockerfileThatExists(t *testing.T) {
	t.Parallel()

	checkout := t.TempDir()
	deployDir := filepath.Join(checkout, "deploy")
	if err := os.MkdirAll(deployDir, 0o750); err != nil {
		t.Fatalf("create deploy directory: %v", err)
	}
	dockerfile := filepath.Join(deployDir, "Dockerfile")
	if err := os.WriteFile(dockerfile, []byte("FROM busybox\n"), 0o600); err != nil {
		t.Fatalf("write Dockerfile: %v", err)
	}

	manager := NewManager(t.TempDir(), nil)
	state := &buildState{
		request: Request{DockerfilePath: "deploy/Dockerfile", ContainerPort: 8080},
		status:  StatusRunning,
	}

	path, contextDir, failure := manager.resolveBuildSource(state, t.TempDir(), checkout, "")
	if failure != "" {
		t.Fatalf("expected no failure, got %q", failure)
	}
	if path != dockerfile || contextDir != checkout {
		t.Fatalf("resolved (%q, %q), want (%q, %q)", path, contextDir, dockerfile, checkout)
	}
}
