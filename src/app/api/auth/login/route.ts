import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSupabaseAdmin } from "@/lib/supabase";
import { setSessionCookie, verifyPassword } from "@/lib/auth";
import { createRequestId, logger } from "@/lib/logger";
import type { SessionUser, UserRole } from "@/types/po";

const LoginSchema = z.object({
  identifier: z.string().trim().min(1, "Username or email is required"),
  password: z.string().min(1, "Password is required"),
});

export async function POST(request: NextRequest) {
  const requestId = createRequestId();
  try {
    const body = await request.json();
    const parsed = LoginSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Please enter both username/email and password." },
        { status: 400 }
      );
    }

    const identifierLower = parsed.data.identifier.toLowerCase();
    const supabase = getSupabaseAdmin();

    const { data: user, error } = await supabase
      .from("users")
      .select("id, username, email, full_name, password_hash, roles")
      .or(`username.eq.${identifierLower},email.eq.${identifierLower}`)
      .maybeSingle();

    if (error) {
      logger.error("Login database query failed", error, {
        requestId,
        route: "POST /api/auth/login",
      });
      return NextResponse.json(
        { error: "Unable to sign in right now. Please try again." },
        { status: 500 }
      );
    }

    if (!user) {
      logger.warn("Login failed: unknown user", {
        requestId,
        route: "POST /api/auth/login",
        identifier: identifierLower,
      });
      return NextResponse.json(
        { error: "Invalid username/email or password." },
        { status: 401 }
      );
    }

    const validPassword = await verifyPassword(parsed.data.password, user.password_hash);
    if (!validPassword) {
      logger.warn("Login failed: incorrect password", {
        requestId,
        route: "POST /api/auth/login",
        userId: user.id,
      });
      return NextResponse.json(
        { error: "Invalid username/email or password." },
        { status: 401 }
      );
    }

    const sessionUser: SessionUser = {
      id: user.id,
      username: user.username,
      email: user.email,
      full_name: user.full_name,
      roles: user.roles as UserRole[],
    };

    await setSessionCookie(sessionUser);

    logger.info("User signed in", {
      requestId,
      route: "POST /api/auth/login",
      userId: sessionUser.id,
      username: sessionUser.username,
    });

    return NextResponse.json({ user: sessionUser }, { status: 200 });
  } catch (err) {
    logger.error("Unhandled login error", err, {
      requestId,
      route: "POST /api/auth/login",
    });
    return NextResponse.json(
      { error: "Unable to process sign-in request." },
      { status: 500 }
    );
  }
}
