The user wrote "orchestrate".

Treat the request as an orchestration, not a single-agent pass. Scope the complete task first, split off substantial independent slices, and delegate those slices in parallel with the available subagent/workflow tools when they share no state. Verify each phase before moving on, keep context-critical work local, and continue until the whole request is complete.
