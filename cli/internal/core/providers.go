package core

// Provider is a model backend an agent can run on. The table mirrors
// PROVIDERS in desktop/src/llm.ts, plus Claude Code, which the coordinator
// can drive with the machine's own sign-in (coordinator/src/brain.ts).
// The choice is saved locally; nothing calls a model yet.
//
// WIRE: whichever process runs the agent (see "Who runs the agent" in
// cli/README.md) needs the provider and model. Either send them with
// CreateAgentRequest (the server has no column for them today) or have the
// CLI run the agent itself and keep them local.
type Provider struct {
	ID           string
	Label        string
	DefaultModel string
	NeedsKey     bool
}

var Providers = []Provider{
	{ID: "anthropic", Label: "Anthropic Claude", DefaultModel: "claude-sonnet-5", NeedsKey: true},
	{ID: "openai", Label: "OpenAI", DefaultModel: "gpt-5", NeedsKey: true},
	{ID: "xai", Label: "xAI Grok", DefaultModel: "grok-4", NeedsKey: true},
	{ID: "ollama", Label: "Ollama (local GPU)", DefaultModel: "qwen3:8b"},
	{ID: "claude-code", Label: "Claude Code (your sign-in)", DefaultModel: "default"},
}

func ProviderByID(id string) (Provider, bool) {
	for _, p := range Providers {
		if p.ID == id {
			return p, true
		}
	}
	return Provider{}, false
}
