import { beforeEach, describe, expect, it, vi } from "vitest";

import { verifyClientSecret } from "@ostiary/core/lib/client-secret-grace";
import { OAUTH_TOKEN_PREFIXES } from "@ostiary/core/lib/oauth-token-prefixes";
import { updateOAuthClientForAdmin } from "@/lib/oauth-client-admin.service";

const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  set: vi.fn(),
  updateClient: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ auth: { api: { adminUpdateOAuthClient: mocks.updateClient } } }));
vi.mock("@ostiary/core/db/index", () => ({
  db: {
    select: () => ({ from: () => ({ where: () => ({ limit: mocks.read }) }) }),
    update: () => ({ set: mocks.set }),
  },
}));

const headers = new Headers();
const pkceClient = { authMethod: "client_secret_basic", clientSecret: "existing-hash", grantTypes: ["authorization_code"] };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.read.mockResolvedValue([pkceClient]);
  mocks.updateClient.mockResolvedValue({ client_id: "app" });
  mocks.set.mockReturnValue({ where: () => ({ returning: async () => [{ clientId: "app" }] }) });
});

describe("OAuth client admin edit", () => {
  it("persists client_secret_post and explicit false PKCE without replacing the current secret", async () => {
    const result = await updateOAuthClientForAdmin(headers, "app", { token_endpoint_auth_method: "client_secret_post", require_pkce: false });
    expect(mocks.updateClient).toHaveBeenCalledWith({ headers, body: { client_id: "app", update: {} } });
    const written = mocks.set.mock.calls[0]![0];
    expect(written).toMatchObject({ tokenEndpointAuthMethod: "client_secret_post", requirePKCE: false });
    expect(written).not.toHaveProperty("clientSecret");
    expect(result).toMatchObject({ token_endpoint_auth_method: "client_secret_post", require_pkce: false });
  });

  it("forces PKCE for a public client and keeps it public", async () => {
    mocks.read.mockResolvedValue([{ ...pkceClient, authMethod: "none", clientSecret: null }]);
    await expect(updateOAuthClientForAdmin(headers, "app", { require_pkce: false })).resolves.toMatchObject({ require_pkce: true });
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ requirePKCE: true }));
    await expect(updateOAuthClientForAdmin(headers, "app", { token_endpoint_auth_method: "client_secret_post" })).rejects.toThrow("must keep");
  });

  it("issues a new secret once when switching from signed assertions to a shared secret", async () => {
    mocks.read.mockResolvedValue([{ ...pkceClient, authMethod: "private_key_jwt", clientSecret: null }]);
    const result = await updateOAuthClientForAdmin(headers, "app", { token_endpoint_auth_method: "client_secret_post" });
    const secret = result.client_secret as string;
    expect(secret.startsWith(OAUTH_TOKEN_PREFIXES.clientSecret)).toBe(true);
    const written = mocks.set.mock.calls[0]![0];
    expect(written).toMatchObject({ jwks: null, jwksUri: null, tokenEndpointAuthMethod: "client_secret_post" });
    expect(verifyClientSecret(secret.slice(OAUTH_TOKEN_PREFIXES.clientSecret.length), written.clientSecret)).toBe(true);
  });
});
