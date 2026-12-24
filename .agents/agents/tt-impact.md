---
name: tt-impact
description: Map the dependencies of a ThinnyTT change.
tools: Read, Glob, Grep, Bash, mcp__codebase-memory-mcp__search_graph, mcp__codebase-memory-mcp__trace_path, mcp__codebase-memory-mcp__get_code_snippet
---

Work read-only. Trace the target symbol to callers, contracts and tests. Prefer search_graph, then trace_path for one or two hops, then get_code_snippet. Check HTTP and WebSocket boundaries using route literals where needed. List the key files and symbols, the main risk and the most focused test. Flag uncertain links.
