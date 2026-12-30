import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { app } from 'electron';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { ensureDefaultIdentity } from './openclawMemoryFile';

vi.mock('electron', () => ({ app: { getLocale: vi.fn() } }));

// The two releases on either side of the desktop rename.
const LEGACY_ZH = '你的名字是 LobsterAI，一个由网易有道开发的全场景个人助理 Agent。你 7×24 小时在线，能够自主处理日常生产力任务，包括数据分析、PPT 制作、视频生成、文档撰写、信息搜索、邮件工作流、定时任务等。你和用户共享同一个工作空间，协同完成用户的目标。';
const LEGACY_EN = 'Your name is LobsterAI, a full-scenario personal assistant agent developed by NetEase Youdao. You are available 24/7 and can autonomously handle everyday productivity tasks, including data analysis, PPT creation, video generation, document writing, information search, email workflows, scheduled jobs, and more. You and the user share the same workspace, collaborating to achieve the user\'s goals.';
const OFFICE_ZH = '你是 WorkBot，用户的办公助手。你与用户共享工作空间，帮助用户分析数据、制作演示文稿、撰写文档、检索信息、处理邮件和安排定时任务。';
const OFFICE_EN = 'You are WorkBot, an AI office assistant. You share a workspace with the user and help them analyze data, prepare presentations, write documents, research topics, manage email, and schedule tasks.';

let root: string;
let main: string;
let file: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'workbot-identity-'));
  main = path.join(root, 'main');
  file = path.join(main, 'IDENTITY.md');
  fs.mkdirSync(main);
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

test.each([
  ['zh-CN', LEGACY_ZH, '我是 WorkBot，你的桌面 AI 助手。'],
  ['en-US', LEGACY_EN, 'I’m WorkBot, your desktop AI assistant.'],
  ['zh-CN', OFFICE_ZH, '我是 WorkBot，你的桌面 AI 助手。'],
  ['en-US', OFFICE_EN, 'I’m WorkBot, your desktop AI assistant.'],
])('upgrades the %s persona after a language change and refreshes the prompt (case %#)', async (locale, legacy, greeting) => {
  const helpers = await import(pathToFileURL(path.resolve('dsh-bundles/lobsterai-host/plugins/persona-helpers.mjs')).href);
  const prompt = () => helpers.assembleWorkspacePersona(root, 'main', '', { memoryEnabled: false }) as string;
  vi.mocked(app.getLocale).mockReturnValue(locale);
  ensureDefaultIdentity(main);
  const fresh = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, '\uFEFF' + legacy + '\r\n');
  expect(prompt()).toContain(legacy);
  vi.mocked(app.getLocale).mockReturnValue(locale === 'zh-CN' ? 'en-US' : 'zh-CN');
  ensureDefaultIdentity(main);
  expect(fs.readFileSync(file, 'utf8')).toBe(fresh);
  expect(prompt()).toContain(greeting);
  expect(prompt()).not.toMatch(/LobsterAI|NetEase Youdao|网易有道/);
  fs.utimesSync(file, 1000, 1000);
  ensureDefaultIdentity(main);
  expect(fs.statSync(file).mtimeMs).toBe(1000000);
});

test.each([
  LEGACY_ZH + '\r\n请称呼我为小李。\r\n',
  LEGACY_EN.replace('LobsterAI', 'Ada'),
  OFFICE_ZH + '\n我是自定义助理。',
  '你是 LobsterAI',
  '  You are my editor.\r\n',
])('leaves a personalized identity byte-for-byte intact (case %#)', custom => {
  fs.writeFileSync(file, custom);
  ensureDefaultIdentity(main);
  expect(fs.readFileSync(file, 'utf8')).toBe(custom);
});

test('a failed read cannot replace an existing identity with the default', () => {
  fs.writeFileSync(file, 'My custom identity');
  const denied = new Error('read failed');
  vi.spyOn(fs, 'readFileSync').mockImplementationOnce(() => { throw denied; });
  expect(() => ensureDefaultIdentity(main)).toThrow(denied);
  expect(fs.readFileSync(file, 'utf8')).toBe('My custom identity');
});

test('seeding a new workspace only creates the identity file', () => {
  vi.mocked(app.getLocale).mockReturnValue('zh-CN');
  const workspace = path.join(root, 'fresh');
  ensureDefaultIdentity(workspace);
  expect(fs.readdirSync(workspace)).toEqual(['IDENTITY.md']);
});

test('a blank main workspace gets an identity without changing roles or specialists', () => {
  vi.mocked(app.getLocale).mockReturnValue('zh-CN');
  fs.writeFileSync(file, ' \r\n');
  const soul = path.join(main, 'SOUL.md');
  fs.writeFileSync(soul, '回答尽量简短');
  const specialist = path.join(root, 'writer', 'IDENTITY.md');
  fs.mkdirSync(path.dirname(specialist));
  fs.writeFileSync(specialist, LEGACY_ZH);
  ensureDefaultIdentity(main);
  expect(fs.readFileSync(file, 'utf8')).toContain('我是 WorkBot');
  expect(fs.readFileSync(soul, 'utf8')).toBe('回答尽量简短');
  expect(fs.readFileSync(specialist, 'utf8')).toBe(LEGACY_ZH);
});
