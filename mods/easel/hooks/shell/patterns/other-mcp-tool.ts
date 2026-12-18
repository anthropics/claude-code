/**
 * A tool of another MCP server, whose results may be charted unasked.
 *
 * The Artifacts server is left out, since it isn't a metrics service.
 */
export const OTHER_MCP_TOOL = /^mcp__(?!easel__|claude-artifacts__)/
