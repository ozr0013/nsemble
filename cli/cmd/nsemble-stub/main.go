// Command nsemble-stub serves the placeholder nsemble API (internal/stub)
// so the CLI can be built and demoed before the real endpoints exist.
//
//	go run ./cmd/nsemble-stub                        # :4100, defaults
//	go run ./cmd/nsemble-stub -prompts-per-hour 3    # hit the quota fast
//	go run ./cmd/nsemble-stub -step-delay 2s         # watch the animations
package main

import (
	"flag"
	"log"
	"net/http"
	"time"

	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/stub"
)

func main() {
	addr := flag.String("addr", ":4100", "listen address")
	perHour := flag.Int("prompts-per-hour", 30, "prompt quota per member per hour")
	rps := flag.Int("rps", 20, "requests per second per token")
	delay := flag.Duration("step-delay", 700*time.Millisecond, "pace of a fake prompt run")
	maxChars := flag.Int("max-prompt-chars", 32_000, "longest accepted prompt")
	flag.Parse()

	srv := stub.New(stub.Options{
		PromptsPerHour:    *perHour,
		RequestsPerSecond: *rps,
		StepDelay:         *delay,
		MaxPromptChars:    *maxChars,
	})
	log.Printf("nsemble placeholder API on http://localhost%s (%d prompts/hour, %d req/s, %s per step)", *addr, *perHour, *rps, *delay)
	log.Fatal(http.ListenAndServe(*addr, logRequests(srv)))
}

type recorder struct {
	http.ResponseWriter
	status int
}

func (r *recorder) WriteHeader(code int) {
	r.status = code
	r.ResponseWriter.WriteHeader(code)
}

func logRequests(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		rec := &recorder{ResponseWriter: w, status: 200}
		next.ServeHTTP(rec, r)
		log.Printf("%s %s %d %s", r.Method, r.URL.Path, rec.status, time.Since(start).Round(time.Millisecond))
	})
}
