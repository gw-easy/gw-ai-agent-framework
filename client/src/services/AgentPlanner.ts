/**
 * Agent Planner —— 为复杂任务生成并执行多步计划
 *
 * 职责：
 *  1. 根据用户输入 + 当前 AgentSpec 生成一份结构化 TaskPlan
 *  2. 逐步执行计划中的每一步（thinking / skill / tool / response）
 *  3. 通过回调向上层（chatStore / UI）实时推送计划与步骤状态
 *  4. 支持中途取消、单步失败自动终止并标记
 *
 * 设计原则：
 *  - Planner 是纯前端编排层，不直接调用 LLM API，所有 LLM / Tool 调用均通过 AgentEngine 代理
 *  - 通过 PlannableAgentEngine 接口解耦 Planner 与 AgentEngine 的具体实现
 *  - 事件回调粒度细化到 Plan 与 Step 两级，便于 UI 做进度渲染
 */

import type { AgentSpec, TaskPlan, TaskStep, Skill } from '@shared/types';
import { SkillRouter, type SkillRouteHit } from './SkillRouter';

/** 计划事件类型 */
export type PlanEvent =
  | { type: 'plan-created'; plan: TaskPlan }
  | { type: 'step-started'; planId: string; stepId: string; index: number }
  | { type: 'step-updated'; planId: string; step: TaskStep; index: number }
  | { type: 'step-completed'; planId: string; stepId: string; index: number }
  | { type: 'step-failed'; planId: string; stepId: string; index: number; error: string }
  | { type: 'plan-completed'; plan: TaskPlan; finalResponse: string }
  | { type: 'plan-failed'; plan: TaskPlan; error: string }
  | { type: 'plan-cancelled'; planId: string };

/** AgentEngine 暴露给 Planner 的最小能力集 */
export interface PlannableAgentEngine {
  readonly currentSpec: AgentSpec | null;
  readonly useRealLLM: boolean;

  /** 让 LLM 产出一段文本（用于 thinking 步骤） */
  think(prompt: string, systemPrompt?: string, options?: { useLLM?: boolean }): Promise<string>;

  /** 加载某个 skill 的完整内容 */
  loadSkill(skillId: string): Promise<Skill | null>;

  /** 获取所有已启用的 skill（供 SkillRouter 路由） */
  listEnabledSkills(): Promise<Skill[]>;

  /** 调用某个 MCP 工具（格式同 AgentEngine.executeMCPTool） */
  callTool(toolName: string, args: any): Promise<any>;

  /** 调用 LLM（供 SkillRouter 精排使用） */
  callRawLLM(messages: any[]): Promise<{ content: string }>;

  /** 产出最终的自然语言回答（整合中间步骤结果） */
  synthesize(
    userInput: string,
    plan: TaskPlan,
    systemPrompt?: string,
    onDelta?: (delta: string) => void,
    signal?: AbortSignal
  ): Promise<string>;
}

/** Planner 配置 */
export interface AgentPlannerOptions {
  maxSteps?: number;
  /** 当步骤失败时是否继续执行后续步骤，默认 false（立即终止） */
  continueOnError?: boolean;
  /** 是否在 thinking 步骤调用真实 LLM 做深度分析 */
  deepThinking?: boolean;
}

/**
 * 根据用户输入 + 当前 Spec 生成一份精简的初始计划。
 *
 * 策略（智能路由）：
 *  1. 先通过 SkillRouter 的 Fast Path 按关键词匹配命中技能
 *  2. 若开启 deepThinking，可额外调用 LLM 对候选技能做精排
 *  3. 仅把命中的 skill 作为计划中的 skill 步骤，未命中的一律跳过
 *  4. 保证计划步骤数量在 maxSteps 以内，始终保留 thinking / response 两步
 */
async function buildInitialPlan(
  userInput: string,
  spec: AgentSpec,
  maxSteps: number,
  engine: PlannableAgentEngine,
  opts: { deepThinking?: boolean } = {}
): Promise<TaskPlan> {
  const steps: TaskStep[] = [];
  const lower = userInput.toLowerCase();

  // 1) thinking
  steps.push({
    id: `step-thinking-${Date.now()}`,
    description: '分析用户意图与可用资源',
    type: 'thinking',
    status: 'pending',
  });

  // 2) 技能智能路由
  const allEnabled = await engine.listEnabledSkills();
  const router = new SkillRouter({ limit: 3, minScore: 0.15 });
  const fastResult = router.matchFast(userInput, allEnabled);
  let hits: SkillRouteHit[] = fastResult.hits;

  // deep 模式：如果有候选集，让 LLM 做精排
  if (opts.deepThinking && hits.length > 0 && engine.useRealLLM) {
    try {
      const llmResult = await router.rerankWithLLM(userInput, hits.map((h) => h.skill), {
        callLLM: engine.callRawLLM.bind(engine),
      });
      if (llmResult.hits.length > 0) {
        hits = llmResult.hits;
      }
    } catch (err) {
      console.warn('[AgentPlanner] Skill 路由 LLM 精排失败，回退到 fast path:', err);
    }
  }

  for (const hit of hits) {
    const description =
      hit.reasons.length > 0
        ? `技能：${hit.skill.name}（${hit.reasons[0]}）`
        : `技能：${hit.skill.name}`;
    steps.push({
      id: `step-skill-${hit.skill.id}-${Date.now()}`,
      description,
      type: 'skill',
      skillId: hit.skill.id,
      status: 'pending',
    });
    if (steps.length >= maxSteps - 1) break;
  }

  // 3) tools：仅当 spec 中声明了有效工具才生成
  //    工具名会组合成 "serverId:toolName" 格式，供 AgentEngine.executeMCPTool 解析
  const validTools = (spec.tools || []).filter((t: any) => t && t.id && t.name);
  if (validTools.length > 0 && steps.length < maxSteps - 1) {
    const tool = validTools[0];
    const qualifiedName = tool.serverId ? `${tool.serverId}:${tool.id}` : tool.id;
    steps.push({
      id: `step-tool-${tool.id}-${Date.now()}`,
      description: `准备工具：${tool.name}（按需调用）`,
      type: 'tool',
      toolName: qualifiedName,
      toolParams: {},
      status: 'pending',
    });
  }

  // 4) response（必定存在，作为最终流式回答）
  steps.push({
    id: `step-response-${Date.now()}`,
    description: '综合结果，生成最终回答',
    type: 'response',
    status: 'pending',
  });

  return {
    id: `plan-${Date.now()}`,
    goal: userInput,
    steps: steps.slice(0, maxSteps),
    currentStepIndex: 0,
    status: 'planning',
    createdAt: new Date().toISOString(),
  };
}

export class AgentPlanner {
  private abortController: AbortController | null = null;
  private _currentPlan: TaskPlan | null = null;

  constructor(
    private readonly engine: PlannableAgentEngine,
    private readonly options: AgentPlannerOptions = {}
  ) {}

  /** 获取当前计划（只读快照） */
  get currentPlan(): TaskPlan | null {
    return this._currentPlan;
  }

  /**
   * 入口：生成计划并逐步执行。
   *
   * @param userInput 用户原始输入
   * @param onEvent 计划生命周期事件回调（供 UI 渲染）
   * @param onDelta 最终答案流式增量回调（供 UI 渲染打字机效果）
   * @param signal 外部可传入的取消信号
   */
  async planAndExecute(
    userInput: string,
    onEvent: (event: PlanEvent) => void,
    onDelta?: (content: string) => void,
    signal?: AbortSignal
  ): Promise<{ plan: TaskPlan; finalResponse: string }> {
    if (!this.engine.currentSpec) {
      throw new Error('AgentPlanner: engine 未初始化，缺少 currentSpec');
    }

    // 清理上一轮的 abort
    this.abortController?.abort();
    this.abortController = new AbortController();
    const combinedSignal = mergeSignals(this.abortController.signal, signal);

    const maxSteps = this.options.maxSteps ?? 8;
    const plan = await buildInitialPlan(userInput, this.engine.currentSpec, maxSteps, this.engine, {
      deepThinking: !!this.options.deepThinking,
    });
    plan.status = 'executing';
    this._currentPlan = plan;

    onEvent({ type: 'plan-created', plan: clonePlan(plan) });

    let finalResponse = '';
    const systemPrompt = this.engine.currentSpec.behavior.systemPrompt || '';

    for (let i = 0; i < plan.steps.length; i++) {
      if (combinedSignal.aborted) {
        plan.status = 'cancelled';
        plan.completedAt = new Date().toISOString();
        onEvent({ type: 'plan-cancelled', planId: plan.id });
        break;
      }

      const step = plan.steps[i];
      plan.currentStepIndex = i;
      step.status = 'in-progress';
      onEvent({ type: 'step-started', planId: plan.id, stepId: step.id, index: i });

      const startedAt = Date.now();

      try {
        switch (step.type) {
          case 'thinking': {
            step.content = await this.engine.think(
              `请分析用户的请求，并给出一段简明的思考过程。\n用户请求：${userInput}`,
              systemPrompt,
              { useLLM: !!this.options.deepThinking }
            );
            step.result = { analysis: step.content };
            break;
          }

          case 'skill': {
            if (!step.skillId) throw new Error('skill 步骤缺少 skillId');
            const skill = await this.engine.loadSkill(step.skillId);
            if (!skill) throw new Error(`技能加载失败：${step.skillId}`);
            step.content = skill.content.instructions;
            step.result = { skillId: skill.id, name: skill.name };
            break;
          }

          case 'tool': {
            if (!step.toolName) {
              // 如果是构造计划时没有成功绑定工具（例如 spec.tools 为空或工具未通过校验），
              // 直接把该步骤标记为 skipped，不中断整个计划
              step.status = 'skipped';
              step.content = '（无可用工具，跳过）';
              break;
            }
            const args = step.toolParams ?? {};
            const result = await this.engine.callTool(step.toolName, args);
            step.result = result;
            step.content = typeof result === 'string' ? result : JSON.stringify(result);
            break;
          }

          case 'response': {
            finalResponse = await this.engine.synthesize(
              userInput,
              plan,
              systemPrompt,
              (delta) => {
                // 1) 内部事件驱动：更新 step 内容，供计划面板预览
                step.content = delta;
                onEvent({ type: 'step-updated', planId: plan.id, step: cloneStep(step), index: i });
                // 2) 向外层（chatStore / UI）透出流式增量，驱动打字机效果
                onDelta?.(delta);
              },
              combinedSignal
            );
            step.content = finalResponse;
            step.result = { finalResponse };
            break;
          }
        }

        step.durationMs = Date.now() - startedAt;
        step.status = 'completed';
        // 关键：把 step.content / result 同步到 store 的克隆对象
        // （因为 plan-created 事件用了 clonePlan，store.currentPlan 与 planner
        // 内部的 plan 不是同一引用，必须显式派发 step-updated 才能让 UI 看到内容）
        onEvent({ type: 'step-updated', planId: plan.id, step: cloneStep(step), index: i });
        onEvent({ type: 'step-completed', planId: plan.id, stepId: step.id, index: i });
      } catch (err) {
        step.durationMs = Date.now() - startedAt;
        step.status = 'failed';
        step.error = err instanceof Error ? err.message : String(err);
        onEvent({ type: 'step-updated', planId: plan.id, step: cloneStep(step), index: i });
        onEvent({
          type: 'step-failed',
          planId: plan.id,
          stepId: step.id,
          index: i,
          error: step.error,
        });

        if (!this.options.continueOnError) {
          plan.status = 'failed';
          plan.completedAt = new Date().toISOString();
          onEvent({
            type: 'plan-failed',
            plan: clonePlan(plan),
            error: step.error,
          });
          throw err;
        }
      }
    }

    if (plan.status === 'executing' || plan.status === 'planning') {
      plan.status = 'completed';
      plan.completedAt = new Date().toISOString();
      onEvent({ type: 'plan-completed', plan: clonePlan(plan), finalResponse });
    }

    return { plan: clonePlan(plan), finalResponse };
  }

  /** 取消当前正在执行的计划 */
  cancel(reason?: string) {
    this.abortController?.abort(reason ? new Error(reason) : undefined);
    if (this._currentPlan && this._currentPlan.status === 'executing') {
      this._currentPlan.status = 'cancelled';
      this._currentPlan.completedAt = new Date().toISOString();
    }
  }

  /** 清空当前计划引用 */
  clear() {
    this._currentPlan = null;
  }
}

// ------------------ helpers ------------------

function clonePlan(p: TaskPlan): TaskPlan {
  return JSON.parse(JSON.stringify(p));
}
function cloneStep(s: TaskStep): TaskStep {
  return JSON.parse(JSON.stringify(s));
}

function mergeSignals(a: AbortSignal, b?: AbortSignal): AbortSignal {
  if (!b) return a;
  if (a.aborted) return a;
  if (b.aborted) return b;

  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  a.addEventListener('abort', onAbort, { once: true });
  b.addEventListener('abort', onAbort, { once: true });
  return ctrl.signal;
}
