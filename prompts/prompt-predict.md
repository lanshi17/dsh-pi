Predict the user's single most likely next message in this coding terminal session.

Rules:
- If a partial draft is provided, complete the user's sentence naturally starting from that exact draft (return either the full completed prompt or only the remaining continuation).
- If no draft is provided, predict the most natural concise next follow-up prompt based on the latest assistant message and workspace task.
- Match the user's language (Chinese if the user writes in Chinese, English if in English).
- Output ONLY the plain single-line prompt text: no quotes, no code fences, no bullet prefix, no explanation, no speaker label like "You:" or "User:".
- Keep it concise and actionable (one short sentence, under 60 characters in Chinese or 14 words in English).
- Never predict slash commands (starting with `/`) unless the user's draft already starts with `/`.
- If there is no clear next prompt to suggest, output nothing.
