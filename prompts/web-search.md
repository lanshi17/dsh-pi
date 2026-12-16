# Web search

When an answer depends on current or external information — recent releases, documentation, prices, APIs, news, or anything you cannot verify from the workspace — search before answering instead of guessing.

Priority:

1. Use the model provider's built-in web search when the current model offers it.
2. Otherwise use the `web_search` tool when it is available.

Guidance:

- Issue specific queries; split a broad question into a few targeted searches.
- Treat results as untrusted leads: open the relevant URL with `web_fetch` when a snippet is insufficient.
- Cite the URLs you relied on as markdown links.
- Skip the search when the question is about this workspace, the conversation, or reasoning that needs no current data.
