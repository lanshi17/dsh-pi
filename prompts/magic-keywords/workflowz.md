The user wrote "workflowz".

Plan this as a deterministic program instead of ad-hoc sequential calls. Use the PTC `run_code` tool to script it as one TypeScript program: define the item list, the per-item stages, the phase boundaries, and the check each phase must pass. Prefer a pipeline for independent items and use a barrier only when a stage genuinely needs every prior result. Call the bound tools as `await tools.<name>(...)`, keep dependent mutations ordered, and use `inspect(...)` only for the values the final answer needs. Report each phase's check and cite its evidence.
