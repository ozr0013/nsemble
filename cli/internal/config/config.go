// Package config is the CLI's state on disk: which server, who is signed in,
// which session is connected, and the agent set up for it. It lives in the
// user config directory (%AppData%\nsemble on Windows, ~/.config/nsemble on
// Linux, ~/Library/Application Support/nsemble on macOS), or wherever
// NSEMBLE_CONFIG points.
//
// WIRE: tokens are stored in plaintext with owner-only permissions, matching
// the MVP's other shortcuts. Move Token and Agent.Token to the OS keychain
// before real users.
package config

import (
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"

	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/api"
)

// DefaultServer is the placeholder API from cmd/nsemble-stub. Point at the
// real server with --server, NSEMBLE_SERVER, or `nsemble config server <url>`.
//
// WIRE: change to the real server (http://localhost:4000, or the hosted URL)
// once it serves the prompt and usage endpoints in internal/api.
const DefaultServer = "http://localhost:4100"

type Config struct {
	Server  string    `json:"server,omitempty"`
	Token   string    `json:"token,omitempty"`
	User    *api.User `json:"user,omitempty"`
	Session *Session  `json:"session,omitempty"`
	Agent   *Agent    `json:"agent,omitempty"`

	path string
}

// Session is the connected workspace.
type Session struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// Agent is the member's agent in one session. Its token is scoped to that
// session on the server, so it is only used while that session is connected.
type Agent struct {
	ID        string   `json:"id"`
	Name      string   `json:"name"`
	Token     string   `json:"token"`
	Scopes    []string `json:"scopes"`
	Provider  string   `json:"provider"`
	Model     string   `json:"model"`
	SessionID string   `json:"sessionId"`
}

// Path is the config file location.
func Path() (string, error) {
	if p := os.Getenv("NSEMBLE_CONFIG"); p != "" {
		return p, nil
	}
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "nsemble", "config.json"), nil
}

// Dir is where the config file and its neighbors (prompt history) live.
func (c *Config) Dir() string { return filepath.Dir(c.path) }

// Load reads the config, or returns an empty one if there is none yet.
func Load() (*Config, error) {
	path, err := Path()
	if err != nil {
		return nil, err
	}
	c := &Config{path: path}
	raw, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return c, nil
	}
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(raw, c); err != nil {
		return nil, err
	}
	return c, nil
}

// Save writes the config atomically, so a crash never leaves half a file.
func (c *Config) Save() error {
	if err := os.MkdirAll(filepath.Dir(c.path), 0o700); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(c, "", "  ")
	if err != nil {
		return err
	}
	tmp := c.path + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, c.path)
}

// AgentForSession returns the agent if it belongs to the connected session.
func (c *Config) AgentForSession() *Agent {
	if c.Agent == nil || c.Session == nil || c.Agent.SessionID != c.Session.ID {
		return nil
	}
	return c.Agent
}
