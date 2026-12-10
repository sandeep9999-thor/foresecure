import React from "react";
import ReactDOM from "react-dom/client";
import { ClerkProvider, SignIn, useAuth, UserButton } from "@clerk/clerk-react";
import App from "./App.jsx";

/* LOGIN SWITCH — set to true to put the site behind the login page again.
   While false, everyone goes straight to the site. All the login code below
   (GatedApp, the Clerk sign-in screen) is left in place, so turning it back on
   is changing this one word and pushing. */
const REQUIRE_LOGIN = false;

const PUBLISHABLE_KEY = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;

if (!PUBLISHABLE_KEY) {
  throw new Error(
    "Missing VITE_CLERK_PUBLISHABLE_KEY — add it to .env.local and to Vercel environment variables."
  );
}

// Clerk appearance — dark modal style kept for the sign-in page.
const clerkAppearance = {
  variables: {
    colorPrimary: "#1D63C4",
    colorBackground: "#FFFFFF",
    colorInputBackground: "#F4F7FB",
    colorInputText: "#0C1B2A",
    colorText: "#0C1B2A",
    colorTextSecondary: "#4A5A6E",
    borderRadius: "10px",
  },
  elements: {
    formButtonPrimary: {
      backgroundColor: "#1D63C4",
      color: "#FFFFFF",
      "&:hover": { backgroundColor: "#0F4C9A" },
    },
    card: {
      boxShadow: "0 8px 40px rgba(15,40,80,0.14)",
      border: "1px solid #DCE3EC",
    },
  },
};

/* GatedApp — renders the full app only when the user is signed in.
   Anyone who isn't signed in sees a full-page branded login screen.
   isLoaded check prevents a flash of the login screen on refresh
   while Clerk re-hydrates the session. */
function GatedApp() {
  const { isLoaded, isSignedIn } = useAuth();

  // Still checking auth state — show nothing to avoid flash
  if (!isLoaded) {
    return (
      <div style={{
        minHeight: "100vh", display: "flex", alignItems: "center",
        justifyContent: "center", background: "#EEF2F7",
      }}>
        <div style={{
          width: 36, height: 36, borderRadius: "50%",
          border: "3px solid #DCE3EC", borderTopColor: "#1D63C4",
          animation: "spin 0.8s linear infinite",
        }} />
        <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
      </div>
    );
  }

  // Not signed in — full-page login wall
  if (!isSignedIn) {
    return (
      <div style={{
        minHeight: "100vh", display: "flex", flexDirection: "column",
        alignItems: "center", justifyContent: "center",
        background: "linear-gradient(135deg, #EEF2F7 0%, #E4EAF1 100%)",
        padding: "24px 16px",
      }}>
        {/* Brand header above the sign-in box */}
        <div style={{ marginBottom: 32, textAlign: "center" }}>
          <img
            src="/images/brand/foresecure-logo.png"
            alt="ForeSecure"
            style={{ height: 44, marginBottom: 12 }}
            onError={(e) => { e.currentTarget.style.display = "none"; }}
          />
          <p style={{
            fontFamily: "'Inter', sans-serif",
            fontSize: 14, color: "#4A5A6E", marginTop: 8, letterSpacing: ".01em",
          }}>
            Global Employee Safety &amp; Risk Intelligence
          </p>
        </div>

        {/* Clerk sign-in — embedded full form, not a modal button */}
        <SignIn
          appearance={clerkAppearance}
          routing="hash"
          signUpUrl="#/sign-up"
        />

        <p style={{
          marginTop: 24, fontFamily: "'Inter', sans-serif",
          fontSize: 12, color: "#6B7A8D", textAlign: "center",
        }}>
          Access restricted to authorised users only.
        </p>
      </div>
    );
  }

  // Signed in — show the full app
  return <App />;
}

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <ClerkProvider
      publishableKey={PUBLISHABLE_KEY}
      afterSignOutUrl="/"
    >
      {REQUIRE_LOGIN ? <GatedApp /> : <App />}
    </ClerkProvider>
  </React.StrictMode>
);