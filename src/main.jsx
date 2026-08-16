import React from "react";
import ReactDOM from "react-dom/client";
import { ClerkProvider } from "@clerk/clerk-react";
import App from "./App.jsx";

// Vite only exposes env vars prefixed with VITE_ to the browser bundle. The
// key itself is safe to ship publicly — that's what "publishable" means — but
// the app can't start without it, so fail loudly here rather than rendering a
// broken auth state later.
const PUBLISHABLE_KEY = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;

if (!PUBLISHABLE_KEY) {
  throw new Error(
    "Missing VITE_CLERK_PUBLISHABLE_KEY — add it to .env.local (see Clerk dashboard → Configure → API Keys)."
  );
}

// Login modal styling. Two layers on purpose:
//   1. `variables` set the palette in the tokens Clerk reads globally.
//   2. `elements` pin specific pieces directly, because across Clerk versions
//      the input-background token alone doesn't always take (that's why the
//      fields first rendered white). Pinning formFieldInput guarantees the
//      dark inputs regardless of which token name the installed build honors.
// The look: dark inputs, a white primary button (per the chosen mockup), and
// dark social/secondary buttons that sit on the site's near-black surface.
const clerkAppearance = {
  variables: {
    colorPrimary: "#FFFFFF",          // white primary button
    colorBackground: "#1B1B1F",       // modal surface (matches the mockup)
    colorInputBackground: "#26262B",  // dark input fields
    colorInputText: "#F2F4F8",
    colorText: "#F2F4F8",
    colorTextSecondary: "#9AA4B6",
    borderRadius: "10px",
  },
  elements: {
    // The primary "Continue"/"Log in" button: white with dark text.
    formButtonPrimary: {
      backgroundColor: "#FFFFFF",
      color: "#0B0E14",
      "&:hover": { backgroundColor: "#ECECEC" },
    },
    // Force the input fields dark even if the token above is ignored.
    formFieldInput: {
      backgroundColor: "#26262B",
      color: "#F2F4F8",
      borderColor: "#2E2E34",
    },
    // Google button: dark to match, not the default white.
    socialButtonsBlockButton: {
      backgroundColor: "#26262B",
      borderColor: "#2E2E34",
      color: "#F2F4F8",
      "&:hover": { backgroundColor: "#2E2E34" },
    },
    card: { backgroundColor: "#1B1B1F" },
  },
};

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    {/* afterSignOutUrl sends users back to the homepage when they log out,
        rather than leaving them on a page that may now be empty. */}
    <ClerkProvider
      publishableKey={PUBLISHABLE_KEY}
      afterSignOutUrl="/"
      appearance={clerkAppearance}
    >
      <App />
    </ClerkProvider>
  </React.StrictMode>
);