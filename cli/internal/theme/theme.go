// Package theme is the nsemble look in a terminal: the palette from
// web/tailwind.config.js (one orange accent on a neutral ground, amber for
// pending, cream text), the glyphs, and the activity animations. Both the
// interactive session and the plain subcommands draw with it.
package theme

import (
	"fmt"
	"math/rand"
	"strings"
	"time"

	"github.com/charmbracelet/lipgloss"
)

// Adaptive pairs keep contrast on light terminals as well as dark ones.
var (
	Accent       = lipgloss.AdaptiveColor{Light: "#c7341a", Dark: "#ff6b47"}
	AccentStrong = lipgloss.AdaptiveColor{Light: "#f84623", Dark: "#f84623"}
	AccentGlow   = lipgloss.AdaptiveColor{Light: "#ff6b47", Dark: "#ffb39f"}
	Text         = lipgloss.AdaptiveColor{Light: "#17170f", Dark: "#f3f1ea"}
	Muted        = lipgloss.AdaptiveColor{Light: "#57544a", Dark: "#a9a69e"}
	Faint        = lipgloss.AdaptiveColor{Light: "#8d8a7c", Dark: "#75726b"}
	Line         = lipgloss.AdaptiveColor{Light: "#c9c6bb", Dark: "#3a3936"}
	Pending      = lipgloss.AdaptiveColor{Light: "#b45309", Dark: "#f5b544"}
	Danger       = lipgloss.AdaptiveColor{Light: "#c0262d", Dark: "#ff7a7a"}
	Success      = lipgloss.AdaptiveColor{Light: "#2f7d32", Dark: "#7bd88f"}
)

var (
	SText    = lipgloss.NewStyle().Foreground(Text)
	SBold    = lipgloss.NewStyle().Foreground(Text).Bold(true)
	SMuted   = lipgloss.NewStyle().Foreground(Muted)
	SFaint   = lipgloss.NewStyle().Foreground(Faint)
	SAccent  = lipgloss.NewStyle().Foreground(Accent)
	SBrand   = lipgloss.NewStyle().Foreground(AccentStrong).Bold(true)
	SPending = lipgloss.NewStyle().Foreground(Pending)
	SDanger  = lipgloss.NewStyle().Foreground(Danger)
	SSuccess = lipgloss.NewStyle().Foreground(Success)
)

// Glyphs. One place to change them if a terminal font lacks one.
const (
	Mark    = "◈" // the nsemble mark, in titles and the status line
	Prompt  = "›" // input prompt and echoed prompts
	Bullet  = "●" // an agent step or reply
	Result  = "⎿" // output that belongs to the line above
	OK      = "✓"
	Fail    = "✗"
	Skip    = "–"
	Queued  = "↳"
	Pointer = "›"
)

// FrameEvery is the animation clock. Every animated thing advances one frame
// per tick, so they stay in step with each other.
const FrameEvery = 90 * time.Millisecond

/* ----------------------------------- pulse ----------------------------------- */

// The activity indicator is three dots, one per voice, swelling in turn like
// parts entering a round. That is the ensemble idea, and it marks nsemble
// apart from a single spinning glyph.
var pulseLevels = []int{0, 0, 1, 2, 2, 1}
var pulseGlyphs = []string{"·", "•", "●"}

// Pulse renders the indicator at animation frame f. It is always 3 cells wide.
func Pulse(f int) string {
	var b strings.Builder
	for voice := 0; voice < 3; voice++ {
		i := ((f-voice*2)%len(pulseLevels) + len(pulseLevels)) % len(pulseLevels)
		level := pulseLevels[i]
		style := SFaint
		switch level {
		case 1:
			style = SAccent
		case 2:
			style = lipgloss.NewStyle().Foreground(AccentStrong)
		}
		b.WriteString(style.Render(pulseGlyphs[level]))
	}
	return b.String()
}

// PulsePlain is Pulse without color, for logs and non-color terminals.
func PulsePlain(f int) string {
	var b strings.Builder
	for voice := 0; voice < 3; voice++ {
		i := ((f-voice*2)%len(pulseLevels) + len(pulseLevels)) % len(pulseLevels)
		b.WriteString(pulseGlyphs[pulseLevels[i]])
	}
	return b.String()
}

/* ---------------------------------- shimmer ---------------------------------- */

// Shimmer renders text in the accent with a bright band sweeping across it,
// then a short rest before the next pass.
func Shimmer(text string, f int) string {
	runes := []rune(text)
	if len(runes) == 0 {
		return ""
	}
	const rest = 8
	center := f%(len(runes)+rest) - 2
	glow := lipgloss.NewStyle().Foreground(AccentGlow).Bold(true)
	near := lipgloss.NewStyle().Foreground(AccentGlow)
	var b strings.Builder
	for i, r := range runes {
		switch d := abs(i - center); {
		case d == 0:
			b.WriteString(glow.Render(string(r)))
		case d <= 2:
			b.WriteString(near.Render(string(r)))
		default:
			b.WriteString(SAccent.Render(string(r)))
		}
	}
	return b.String()
}

/* ----------------------------------- verbs ----------------------------------- */

// Verbs name what an agent is doing while it works. Claude Code has its own
// whimsical list; nsemble's are about playing together.
var Verbs = []string{
	"Tuning", "Harmonizing", "Rehearsing", "Conducting", "Orchestrating",
	"Arranging", "Composing", "Riffing", "Improvising", "Counting in",
	"Jamming", "Scoring", "Modulating", "Syncopating", "Ensembling",
}

func RandomVerb() string { return Verbs[rand.Intn(len(Verbs))] }

/* ---------------------------------- helpers ---------------------------------- */

// Elapsed formats a duration the way the activity line shows it: 4s, 1m 05s.
func Elapsed(d time.Duration) string {
	s := int(d.Round(time.Second) / time.Second)
	if s < 60 {
		return fmt.Sprintf("%ds", s)
	}
	return fmt.Sprintf("%dm %02ds", s/60, s%60)
}

// Bar renders a quota meter: filled cells for what is used.
func Bar(used, total, width int) string {
	if total <= 0 || width <= 0 {
		return ""
	}
	filled := used * width / total
	if used > 0 && filled == 0 {
		filled = 1
	}
	if filled > width {
		filled = width
	}
	style := SAccent
	if total-used <= total/10 {
		style = SPending
	}
	return style.Render(strings.Repeat("━", filled)) + SFaint.Render(strings.Repeat("━", width-filled))
}

// Progress renders a boot progress bar for a fraction between 0 and 1, with
// half-cell resolution so the fill glides instead of jumping.
func Progress(fraction float64, width int) string {
	if fraction < 0 {
		fraction = 0
	}
	if fraction > 1 {
		fraction = 1
	}
	halves := int(fraction * float64(width*2))
	full, half := halves/2, halves%2
	rest := width - full - half
	out := SAccent.Render(strings.Repeat("━", full))
	if half == 1 {
		out += SAccent.Render("╸")
	}
	return out + SFaint.Render(strings.Repeat("━", rest))
}

func abs(n int) int {
	if n < 0 {
		return -n
	}
	return n
}
