/**
 * A tool of another MCP server, whose results may be charted unasked.
 *
 * Of the Artifacts server's tools, only a read can return metrics.
 */
export const OTHER_MCP_TOOL =
  /^mcp__(?!easel__|claude-artifacts__(?!(?:db_)?(?:get|list|query|read)))/
