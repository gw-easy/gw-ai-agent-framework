/**
 * SkillRouter —— 根据用户输入智能路由到最相关的 Skill
 *
 * 设计两层路由：
 *  - Fast Path：基于关键词 / 标签 / 描述 的启发式匹配，零延迟、始终可用
 *  - Deep Path（可选）：当调用方开启 "深度思考" 时，把候选 skill 列表交给 LLM
 *    做一次语义精排，返回更精准的优先级列表
 *
 * 目标：避免 Planner 在 buildInitialPlan 时无脑把所有 enabled skills 都塞进计划，
 *       真正做到"按用户意图选择合适的 skill"。
 */

import type { Skill } from '@shared/types/skill';

/** 路由命中结果 */
export interface SkillRouteHit {
  skill: Skill;
  /** 0~1，越高越相关 */
  score: number;
  /** 命中原因（供 UI 展示，例如：命中关键词 ["合同","违约"]） */
  reasons: string[];
}

export interface SkillRouteResult {
  /** 按相关性从高到低排序 */
  hits: SkillRouteHit[];
  /** 本次路由的总耗时（ms），供调试 */
  durationMs: number;
  /** 路由模式 */
  mode: 'fast' | 'llm';
}

export interface SkillRouterOptions {
  /** 最多返回多少个命中 skill，默认 3 */
  limit?: number;
  /** 最低阈值（0~1），低于阈值的 skill 会被过滤 */
  minScore?: number;
}

/** 一个可调用 LLM 的最小接口（与 AgentPlanner 保持同样风格） */
export interface SkillRouterLLM {
  callLLM(messages: any[]): Promise<{ content: string }>;
}

export class SkillRouter {
  constructor(private readonly options: SkillRouterOptions = {}) {}

  /**
   * Fast Path：基于关键词的启发式匹配
   */
  matchFast(userInput: string, skills: Skill[]): SkillRouteResult {
    const started = Date.now();
    const limit = this.options.limit ?? 3;
    const minScore = this.options.minScore ?? 0.15;
    const input = userInput.toLowerCase();
    const tokens = this.tokenize(input);

    const hits: SkillRouteHit[] = skills
      .filter((s) => !s.metadata || !('enabled' in (s as any)) || (s as any).enabled !== false)
      .map((skill) => {
        const reasons: string[] = [];
        let score = 0;

        // 1) triggerKeywords 命中（权重最高）
        const keywords = (skill.metadata?.triggerKeywords ?? []).map((k) => k.toLowerCase());
        for (const kw of keywords) {
          if (kw && input.includes(kw)) {
            score += 0.5;
            reasons.push(`命中触发词「${kw}」`);
          }
        }

        // 2) tags 命中
        const tags = (skill.metadata?.tags ?? []).map((t) => t.toLowerCase());
        for (const tag of tags) {
          if (tag && tokens.has(this.normalize(tag))) {
            score += 0.15;
            reasons.push(`命中标签「${tag}」`);
          }
        }

        // 3) description / name 子串命中
        const haystack = `${skill.name} ${skill.description} ${skill.metadata?.tags?.join(' ')}`.toLowerCase();
        for (const token of tokens) {
          if (token.length >= 2 && haystack.includes(token)) {
            score += 0.1;
            reasons.push(`描述/名称匹配「${token}」`);
          }
        }

        // 4) category 命中
        if (skill.category && tokens.has(skill.category.toLowerCase())) {
          score += 0.1;
          reasons.push(`分类匹配「${skill.category}」`);
        }

        return { skill, score, reasons };
      })
      .filter((h) => h.score >= minScore)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);

    return {
      hits,
      durationMs: Date.now() - started,
      mode: 'fast',
    };
  }

  /**
   * Deep Path：在 Fast Path 候选集基础上，调用 LLM 做语义精排
   * @param userInput 用户输入
   * @param skills 候选 skill 列表（通常是 Fast Path 的 hits）
   * @param llm 可调用 LLM 的适配器
   */
  async rerankWithLLM(
    userInput: string,
    skills: Skill[],
    llm: SkillRouterLLM
  ): Promise<SkillRouteResult> {
    const started = Date.now();
    const limit = this.options.limit ?? 3;

    const candidateList = skills.map((s, i) => ({
      index: i,
      id: s.id,
      name: s.name,
      description: s.description,
      keywords: s.metadata?.triggerKeywords ?? [],
      tags: s.metadata?.tags ?? [],
    }));

    const messages = [
      {
        role: 'system',
        content:
          '你是一个技能路由器。根据用户输入，从候选技能中选出最相关的 1~3 个，' +
          '并给出相关性分数（0~1）。仅输出严格 JSON，格式：' +
          '{"ranked":[{"index":0,"score":0.9,"reason":"..."}]}。',
      },
      {
        role: 'user',
        content: `用户输入：${userInput}\n\n候选技能列表（JSON）：\n${JSON.stringify(candidateList)}`,
      },
    ];

    try {
      const resp = await llm.callLLM(messages);
      const text = resp.content || '';
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (!jsonMatch) {
        return { hits: [], durationMs: Date.now() - started, mode: 'llm' };
      }
      const parsed = JSON.parse(jsonMatch[0]) as {
        ranked: { index: number; score: number; reason?: string }[];
      };

      const hits: SkillRouteHit[] = parsed.ranked
        .map((r) => {
          const skill = skills[r.index];
          if (!skill) return null;
          const reasons: string[] = [];
          if (r.reason) reasons.push(`LLM: ${r.reason}`);
          return { skill, score: Math.max(0, Math.min(1, r.score)), reasons };
        })
        .filter((h): h is SkillRouteHit => h !== null)
        .sort((a, b) => b.score - a.score)
        .slice(0, limit);

      return { hits, durationMs: Date.now() - started, mode: 'llm' };
    } catch (err) {
      console.warn('[SkillRouter] LLM 精排失败，降级为 fast path:', err);
      return {
        hits: skills
          .map((skill) => ({ skill, score: 0.5, reasons: ['LLM 精排失败，回退到候选集前几名'] }))
          .slice(0, limit),
        durationMs: Date.now() - started,
        mode: 'llm',
      };
    }
  }

  // ------------------ helpers ------------------

  private normalize(s: string): string {
    return s.trim().toLowerCase();
  }

  private tokenize(input: string): Set<string> {
    // 简单分词：按非字母数字 + 下划线切分，同时保留原始连续序列
    const tokens = new Set<string>();
    const raw = input.split(/[^a-z0-9_\u4e00-\u9fa5]+/i);
    for (const r of raw) {
      const v = r.trim().toLowerCase();
      if (v.length >= 2) tokens.add(v);
    }
    return tokens;
  }
}
