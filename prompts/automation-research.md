Autoresearch iteration {{iteration}}. Goal: {{goal}}
{{baselineLine}}
Run exactly one new, small, reversible experiment. Use tools to measure the candidate under the same conditions and run independent correctness checks. Report the actual commands and results.
Keep only a strictly better candidate that passed verification. Otherwise revert only your experiment and verify restoration. Never disturb unrelated or pre-existing changes, commit, or bypass approvals.
If blocked, unsafe, unable to measure or validate, or the goal is already met, explain why and end with AUTORESEARCH STOP. Do not invent data.
Otherwise end with one AUTORESEARCH line and valid JSON (no code fence). Use direction min or max, numeric baseline and candidate, boolean verified and decision keep or revert. Replace every example value with your actual result:
AUTORESEARCH {"metric":"latency (ms)","direction":"min","baseline":10,"candidate":12,"experiment":"batched reads","validation":"all output checks passed","verified":true,"decision":"revert"}
