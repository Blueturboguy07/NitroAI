#!/bin/bash
# Test only, never merged: the Mac part of the zoom proof.
set -u
swiftc -O zoomproof/in.swift -o "$OUT/../in"; IN="$OUT/../in"
ask() { curl -s -m 20 "http://127.0.0.1:18431/$1" ${2:+--data-binary "$2"}; }
zoom() { ask state | node -p 'JSON.parse(require("fs").readFileSync(0)).ok.at(-1).zoom'; }
say() { echo "$*" | tee -a "$OUT/result-mac.txt"; }
start() { node_modules/electron/dist/Electron.app/Contents/MacOS/Electron . > "$OUT/mac-$RANDOM.log" 2>&1 & PID=$!; for _ in $(seq 60); do sleep 1; ask state | grep -q '"url"' && break; done; sleep 2; ask 'size?w=1200&h=700&x=40&y=40' > /dev/null; sleep 1; "$IN" click 640 54; "$IN" move 700 400; sleep 1; }
stop() { ask quit > /dev/null; wait "$PID"; sleep 1; }
try() { local n="$1"; shift; local a; a=$(zoom); "$IN" "$@"; sleep 0.5; say "$n: $a -> $(zoom)"; }
start; say "seed $(ask seed)"; stop; start
say "window $(ask state)"
try 'Cmd and = (no Shift)' key 24 cmd;        "$IN" key 29 cmd; sleep .4
try 'Cmd and + (with Shift)' key 24 cmd shift; "$IN" key 29 cmd; sleep .4
try 'Cmd and + of the number block' key 69 cmd; "$IN" key 29 cmd; sleep .4
try 'Cmd and -' key 27 cmd
try 'Cmd and 0' key 29 cmd
try 'Ctrl and = (Mac: nothing)' key 24 ctrl
try 'Cmd and wheel up' wheel 3 cmd
try 'Ctrl and wheel up' wheel 3 ctrl
ask js "history.pushState({}, '', '/notes/n1/editor'); dispatchEvent(new PopStateEvent('popstate', { state: {} })); window.__w = []; addEventListener('wheel', (e) => __w.push([e.ctrlKey, e.metaKey, Math.round(e.deltaY)]), { capture: true, passive: true }); 1" > /dev/null; sleep 1
"$IN" move 400 400; try 'wheel, no key' wheel -3; "$IN" wheel 1 cmd; "$IN" wheel 1 ctrl; sleep .5
say "wheel events that reached the page: $(ask js 'JSON.stringify(__w)')"
"$IN" key 24 cmd; "$IN" key 24 cmd; sleep .5; a=$(zoom); ask 'shot?name=mac-editor' > /dev/null; stop; start; say "set $a; after a new start of the app $(zoom)"; "$IN" key 29 cmd; sleep .4; stop
say end
