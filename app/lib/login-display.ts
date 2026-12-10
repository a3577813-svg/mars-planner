// Display state for the existing cabinets. The API authenticates with its HttpOnly session cookie.
export const loginDisplayCookie = process.env.NODE_ENV === "production" ? "__Host-mars-login-display" : "mars-login-display";

export const loginPaths = {
  student7: "/student",
  student8: "/senior/cabinet-preview",
  teacher: "/teacher",
  methodist: "/methodist",
  admin: "/admin",
} as const;

export type LoginRole = keyof typeof loginPaths;
