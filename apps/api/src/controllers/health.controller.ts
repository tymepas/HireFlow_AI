import type { RequestHandler } from "express";
import type { Env } from "../schemas/env.js";
import { getHealth } from "../services/health.service.js";

export const healthController =
  (env: Env): RequestHandler =>
  (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json(getHealth(env));
  };
