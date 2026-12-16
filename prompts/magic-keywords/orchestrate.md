The user wrote "orchestrate".

Scope the complete task first, split off substantial independent slices, and delegate those slices in parallel when they share no state. When `dsh_decide` is available, submit the plan there and use `dsh_dispatch` for each ready wave. Otherwise use the available subagent/workflow tools. Verify each phase before moving on, keep context-critical work local, and continue until the whole request is complete.
