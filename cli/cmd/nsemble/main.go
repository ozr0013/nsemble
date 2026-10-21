// Command nsemble is the nsemble CLI. See internal/cmd.
package main

import (
	"os"

	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/cmd"
)

func main() { os.Exit(cmd.Execute()) }
