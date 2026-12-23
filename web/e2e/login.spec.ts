import { expect, test, type Page } from "@playwright/test";

const { API_URL, SECRET_KEY, MAILPIT_URL } = process.env as Record<string, string>;
const admin = (path: string, body: unknown) =>
  fetch(`${API_URL}/auth/v1/${path}`, {
    method: "POST",
    headers: { apikey: SECRET_KEY!, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

async function emailLink(to: string, subject: RegExp): Promise<string> {
  let link: string | undefined;
  await expect(async () => {
    const found = await (await fetch(`${MAILPIT_URL}/api/v1/search?query=to:${to}`)).json();
    const mail = found.messages.find((m: { Subject: string }) => subject.test(m.Subject));
    const { HTML } = await (await fetch(`${MAILPIT_URL}/api/v1/message/${mail.ID}`)).json();
    link = /href="([^"]+)"/.exec(HTML)![1]!.replaceAll("&amp;", "&");
  }).toPass({ timeout: 10_000 });
  return link!;
}

async function signIn(page: Page, email: string, password: string) {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

async function choosePassword(page: Page, password: string) {
  await expect(page.getByRole("heading", { name: "Choose a password" })).toBeVisible();
  await page.getByLabel("New password").fill(password);
  await page.getByLabel("Repeat password").fill(password);
  await page.getByRole("button", { name: "Save" }).click();
}

const signedIn = (page: Page) => page.getByRole("heading", { name: "You're signed in" });

test("an invited person sets a password, signs in and can reset it", async ({ page }) => {
  const email = `invited-${Date.now()}@example.com`;
  expect((await admin("invite", { email, data: { full_name: "Test Planner" } })).ok).toBe(true);

  const invite = await emailLink(email, /invite/i);
  await page.goto(invite);
  // A reload must not skip choosing a password.
  await expect(page.getByText(email)).toBeVisible();
  await page.reload();
  await choosePassword(page, "first-password-1");
  await expect(signedIn(page)).toBeVisible();
  await expect(page.getByText("Test Planner")).toBeVisible();
  await expect(page.getByText("planner", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByText(/sign up/i)).toHaveCount(0);
  await signIn(page, email, "wrong-password-1");
  await expect(page.getByRole("alert")).toHaveText("That email and password don't match.");
  await signIn(page, email, "first-password-1");
  await expect(signedIn(page)).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();

  await page.getByRole("link", { name: "Forgot your password?" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByRole("status")).toContainText("a reset link is on its way");
  await page.goto(await emailLink(email, /reset/i));
  await choosePassword(page, "second-password-2");
  await expect(signedIn(page)).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  await page.goto(invite); // already used
  await expect(page.getByRole("alert")).toContainText("expired or was already used");
});
