The user wrote "workflowz".

Plan this as a deterministic workflow instead of ad-hoc sequential calls. Use the workflow tool to script it: define the item list, the per-item stages, the phase boundaries, and the check each phase must pass. Prefer a pipeline for independent items and use a barrier only when a stage genuinely needs every prior result. Keep the workflow result structured so the final answer can cite the phases and their evidence.
