import { json, verifyHost } from "@/lib/http";
import { oauthScope, resourceFor } from "@/lib/oauth";

export const runtime = "nodejs";

export async function GET(request: Request, { params }: { params: Promise<{ metadata: string[] }> }) {
  const { url } = verifyHost(request);
  const path = (await params).metadata.join("/");
  const origin = url.origin;
  if (path === "oauth-protected-resource" || path === "oauth-protected-resource/mcp") {
    return json({ resource: resourceFor(origin), authorization_servers: [origin], scopes_supported: [oauthScope], bearer_methods_supported: ["header"] });
  }
  if (path === "oauth-authorization-server") return json({
    issuer: origin, authorization_endpoint: origin + "/oauth/authorize", token_endpoint: origin + "/oauth/token",
    registration_endpoint: origin + "/oauth/register", client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true, scopes_supported: [oauthScope],
    response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"], code_challenge_methods_supported: ["S256"],
  });
  return json({ error: "Not found" }, 404);
}
