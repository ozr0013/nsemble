package commands

import (
	"reflect"
	"testing"
)

func TestParse(t *testing.T) {
	for _, tc := range []struct {
		in   string
		name string
		args []string
		ok   bool
	}{
		{"/connect ws_1", "connect", []string{"ws_1"}, true},
		{"  /HELP  ", "help", []string{}, true},
		{"/", "", nil, false},
		{"hello /connect", "", nil, false},
	} {
		name, args, ok := Parse(tc.in)
		if name != tc.name || ok != tc.ok || (ok && !reflect.DeepEqual(args, tc.args)) {
			t.Errorf("Parse(%q) = %q %v %v, want %q %v %v", tc.in, name, args, ok, tc.name, tc.args, tc.ok)
		}
	}
}

func TestMatchRanksPrefixesFirst(t *testing.T) {
	got := Match("s")
	if len(got) == 0 || got[0].Name != "sessions" && got[0].Name != "status" {
		t.Fatalf("Match(s)[0] = %v, want a command starting with s", got)
	}
	for _, c := range Match("con") {
		if c.Name == "disconnect" {
			return // "disconnect" contains "con" and ranks after "connect"
		}
	}
	t.Fatal("Match(con) dropped the substring match /disconnect")
}

func TestAliases(t *testing.T) {
	if c, ok := Lookup("quit"); !ok || c.Name != "exit" {
		t.Fatalf("Lookup(quit) = %v, %v", c, ok)
	}
	if _, ok := Lookup("nope"); ok {
		t.Fatal("Lookup(nope) found something")
	}
}

func TestOnlySideEffectFreeCommandsRunAnytime(t *testing.T) {
	allowed := map[string]bool{"help": true, "clear": true, "exit": true}
	for _, c := range All() {
		if c.Anytime && !allowed[c.Name] {
			t.Errorf("/%s may run mid-prompt; is it really free of side effects?", c.Name)
		}
	}
}

func TestEveryNetworkCommandHasABusyLabel(t *testing.T) {
	// Inline commands block the UI thread. The ones known to call the
	// server must say so, so they run as cancellable jobs.
	for _, name := range []string{"status", "usage", "sessions", "connect"} {
		if c, _ := Lookup(name); c.Busy == "" {
			t.Errorf("/%s calls the server but has no Busy label", name)
		}
	}
}
