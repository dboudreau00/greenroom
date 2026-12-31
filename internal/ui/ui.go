// Package ui embeds the portal front end: one HTML shell, one stylesheet,
// one script and a small one that runs before the first paint, no build step.
package ui

import "embed"

// Files holds the static portal assets.
//
//go:embed index.html boot.js app.js style.css
var Files embed.FS
