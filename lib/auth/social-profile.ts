type SocialProfile = {
  id: string;
  name: string | null;
  email: string | null;
  image: string | null;
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

export function socialProfileText(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function identity(value: unknown): string {
  const id = typeof value === "number" && Number.isSafeInteger(value)
    ? String(value) : socialProfileText(value);
  if (!id) throw new Error("OAuthProfileIdentityMissing");
  return id;
}

// Kakao OIDC includes nickname/picture only when the corresponding scope is consented.
export function kakaoSocialProfile(value: unknown): SocialProfile {
  const profile = record(value);
  return {
    id: identity(profile.sub),
    name: socialProfileText(profile.nickname),
    email: socialProfileText(profile.email),
    image: socialProfileText(profile.picture),
  };
}

export function naverSocialProfile(value: unknown): SocialProfile {
  const profile = record(record(value).response);
  return {
    id: identity(profile.id),
    name: socialProfileText(profile.name) ?? socialProfileText(profile.nickname),
    email: socialProfileText(profile.email),
    image: socialProfileText(profile.profile_image),
  };
}

// Omitted optional consent must never erase an existing profile.
export function socialProfileUpdate(user: { name?: unknown; image?: unknown }) {
  const name = socialProfileText(user.name);
  const image = socialProfileText(user.image);
  return { ...(name ? { name } : {}), ...(image ? { image } : {}) };
}
