import { z } from "zod";
import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { copy } from "@/lib/i18n";
import { sqliteWriteTransaction } from "@/lib/sqlite-write";
import { ReplaySessionError, replayErrorResponse } from "@/lib/replay-sessions/scope";
import { growthRealm } from "./rules";
import { growthProgress, realmLabel } from "./presentation";
import { assertUserExists } from "./ownership";
import type { ProfileSession, UserIdentity } from "./types";
import { avatarChoice, decodeAvatar } from "./avatar";
import { AvatarError } from "./avatar-storage";
import { initializeWallet } from "@/lib/user-wallet/service";

export const profileInput = z.object({ nickname: z.string().trim().refine(value => Array.from(value).length >= 1 && Array.from(value).length <= 24), avatar: avatarChoice.optional() }).strict();
export function userIdentity(user: { id: string; nickname: string; avatar?: string; growth?: { totalXp: number; realm: string } | null }): UserIdentity {
  const current = growthRealm(user.growth?.totalXp ?? 0, user.growth?.realm === "FOUNDATION");
  return { id: user.id, nickname: user.nickname, avatar: decodeAvatar(user.avatar), realmLabel: realmLabel(current.realm, current.layer), growth: growthProgress(user.growth?.totalXp ?? 0, user.growth?.realm === "FOUNDATION") };
}
export async function saveProfile(input: z.infer<typeof profileInput>, id?: string, uploadedAvatar?: string) {
  return sqliteWriteTransaction(prisma, async tx => {
    if (id) await assertUserExists(tx, id);
    const avatar = uploadedAvatar ?? (input.avatar ? `PRESET:${input.avatar.preset}` : undefined);
    const data = { nickname: input.nickname, ...(avatar ? { avatar } : {}) };
    const row = id ? await tx.userProfile.update({ where: { id }, data, include: { growth: true } }) : await tx.userProfile.create({ data: { ...data, growth: { create: {} } }, include: { growth: true } });
    if (!id) await initializeWallet(tx, row.id);
    return userIdentity(row);
  });
}
export async function sessionPage(params: URLSearchParams, fixedUserId?: string) {
  const page = Math.min(1_000_000, Math.max(1, Number.parseInt(params.get("page") ?? "1") || 1));
  const search = (params.get("search") ?? "").trim().slice(0, 100);
  const mode = params.get("mode");
  const where: Prisma.ReplaySessionWhereInput = {
    ...(fixedUserId ? { userId: fixedUserId } : params.get("userId") ? { userId: params.get("userId")! } : {}),
    ...(search ? { name: { contains: search } } : {}), ...(mode === "training" ? { mode: { in: ["TRAINING", "RANDOM_TRAINING"] } } : mode === "replay" ? { mode: "LIVE_REPLAY" } : {}),
  };
  return prisma.$transaction(async tx => {
    const total = await tx.replaySession.count({ where });
    const activePage = Math.min(page, Math.max(1, Math.ceil(total / 20)));
    const rows = await tx.replaySession.findMany({ where, skip: (activePage - 1) * 20, take: 20, orderBy: [{ createdAt: "desc" }, { id: "desc" }], include: {
      dataset: { select: { name: true, symbol: true } }, activeProjection: { select: { _count: { select: { entries: true } } } },
      propAccount: { select: { rounds: { select: { projection: { select: { _count: { select: { entries: true } } } } } } } },
      randomRounds: { select: { projection: { select: { _count: { select: { entries: true } } } } } },
    } });
    const items: ProfileSession[] = rows.map(row => ({ id: row.id, datasetId: row.datasetId, name: row.name, market: `${row.dataset.name} · ${row.dataset.symbol}`, mode: row.mode === "RANDOM_TRAINING" ? "random" : row.mode === "TRAINING" ? "training" : "replay", account: row.accountCategory === "PROP_PRACTICE" ? "prop" : "default", trades: row.mode === "RANDOM_TRAINING" ? row.randomRounds.reduce((n, round) => n + round.projection._count.entries, 0) : row.propAccount ? row.propAccount.rounds.reduce((n, round) => n + round.projection._count.entries, 0) : row.activeProjection?._count.entries ?? 0,
      created: row.createdAt.toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false }), eligibility: !row.userId ? "unassigned" : row.growthEligible ? "growth" : "replay" }));
    return { items, page: activePage, pageSize: 20, total };
  });
}
export function userErrorResponse(error: unknown) {
  if (error instanceof AvatarError) return NextResponse.json({ error: error.message }, { status: error.status });
  if (error instanceof SyntaxError || error instanceof z.ZodError) return NextResponse.json({ error: copy.userGrowth.invalidRequest }, { status: 400 });
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return NextResponse.json({ error: copy.userGrowth.nicknameTaken }, { status: 409 });
  return replayErrorResponse(error);
}
export async function requireProfile(id: string) {
  const user = await prisma.userProfile.findUnique({ where: { id }, include: { growth: true } });
  if (!user) throw new ReplaySessionError("USER_NOT_FOUND", 404, copy.userGrowth.userMissing);
  return userIdentity(user);
}
