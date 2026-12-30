import { ArrowDownTrayIcon, BookOpenIcon, ComputerDesktopIcon } from '@heroicons/react/24/outline';
import Markdown from 'react-markdown';

import { Platform, type PlatformKey, type Release } from '../contract.ts';
import {
  date,
  en,
  isPages,
  labels,
  type PageProps,
  path,
  project,
  routes,
  t,
  usePanel,
  windowsInstaller,
} from './shared';

const guides = isPages
  ? [
      [
        t('快速开始', 'Quickstart'),
        t(
          `## 先体验一条任务

打开[产品体验](${routes.demo})，选择「数据分析」，再把示例改成自己的需求。点击发送可复制提示词。官网仅演示交互，输入的任务不会发给模型。

## 在电脑上启动 WorkBot

${windowsInstaller ? `在 Windows x64 电脑上[下载安装包](${windowsInstaller})。此版本未签名，请确认下载来源，退出已有客户端后再安装。\n\n` : ''}开发者可从 [WorkBot 源码仓库](${project}) 获取代码。请先按仓库说明准备 Node.js 和 npm，在项目根目录执行以下命令。

\`\`\`sh
npm install
npm run electron:dev
\`\`\`

启动后在设置中配置模型。先用测试文档在独立工作区试运行，检查权限提示并核对成果。`,
          `## Try a sample

Open [Explore](${routes.demo}), choose Data analysis and edit the example. Select Send to copy your prompt. The demo does not send tasks to a model.

## Run WorkBot on your computer

${windowsInstaller ? `[Download the Windows x64 installer](${windowsInstaller}). This build is unsigned. Check the source and quit the running client before installing.\n\n` : ''}Developers can get the source from [the WorkBot repository](${project}). Install the Node.js and npm versions listed there. In the project root run the following commands.

\`\`\`sh
npm install
npm run electron:dev
\`\`\`

Configure a model in Settings. Start with test files in a separate workspace, review permissions and inspect the results.`,
        ),
      ],
      [
        t('整理文档', 'Organize documents'),
        t(
          `## 把会议纪要整理成待办

在电脑上新建工作区，放入一份可用于测试的会议记录。新建任务并粘贴下面的要求。

> 阅读工作区中的会议记录，按负责人整理待办事项。列出截止日期和原文依据，把没有明确日期的事项标为待确认。结果保存到新的 Markdown 文件。

核对人名和日期，确认原始文件没有被改写。`,
          `## Turn meeting notes into actions

Add sample notes to a new desktop workspace. Create a task and paste this prompt.

> Review the meeting notes, group actions by owner and list due dates with supporting quotes. Mark missing dates as unconfirmed. Save the output in a new Markdown file.

Review dates and names and make sure the source file is unchanged.`,
        ),
      ],
      [
        t('定时任务', 'Schedules'),
        t(
          `## 每周整理工作记录

先手动运行一次周报任务，确认目录和结果。打开桌面端的定时任务，选择每周五 17 点，指定要汇总的目录、时间范围和文件名。

运行时请确保设备和客户端可用。可以在[工作台演示](${routes.home}?view=4#demo)查看示例。`,
          `## Weekly review

Run a weekly report once and check the result. In desktop schedules, choose Friday at 5 pm and specify the folder, date range and output file.

Keep the computer and client available at run time. See the [schedule preview](${routes.home}?view=4#demo).`,
        ),
      ],
    ]
  : [
      [
        t('快速开始', 'Quickstart'),
        t(
          `## 安装桌面端

在[下载中心](/download-list)选择适用的系统。Windows 使用 x64 安装程序。安装前请确认下载来源。尚未发布的平台不会显示下载按钮。

## 创建第一个任务

1. 启动 WorkBot。在设置中选择可用的模型，按提示填写自己的模型配置。
2. 新建一个空文件夹作为工作区，放入一份测试文档。
3. 新建任务，输入「请阅读工作区里的文档，提取三条结论和下一步行动，保存到新的 Markdown 文件」。
4. 确认所需权限，完成后检查输出文件。

建议先用副本练习，确认输出正确后再处理原文件。`,
          `## Install the desktop app

Choose your operating system in [Downloads](/download-list). Use the x64 installer on Windows. Check the download source before installing.

## Create a task

1. Open WorkBot and configure an available model in Settings.
2. Choose an empty folder and add a test document.
3. Ask WorkBot to read the document and write three findings and next steps to a new Markdown file.
4. Review requested permissions, then check the result.

Practice on copies before using original files.`,
        ),
      ],
      [
        t('保存与执行任务', 'Save and run tasks'),
        t(
          `## 从演示到真实任务

在[产品体验](/#demo)里选择专家、岗位套件或示例任务。点击发送后，可复制提示词到桌面客户端。

选择登录并保存后，网站会暂存文本。登录或注册后，再点一次「保存任务」写入账户。可在[我的任务](/portal/drafts)复制或删除。

## 在线提问

管理员配置模型后，任务页会显示「在线提问」。确认后，网站将任务文本发送到配置的模型服务，成功返回文本扣除 1 积分。仅支持文本问答，无法访问你的本地文件。`,
          `## From demo to desktop

Choose a sample in [Explore](/#demo). Send it and copy the prompt into WorkBot.

Sign in to save a draft. After signing in, select Save task to store it. Copy or delete drafts in [My tasks](/portal/drafts).

## Online questions

If an administrator configures a model, select Ask online. Confirmation shares your text with the configured provider. A successful response costs one credit. The website cannot access your files.`,
        ),
      ],
      [
        t('定时任务', 'Schedules'),
        t(
          `## 每周整理工作记录

在桌面端的定时任务中创建任务，选择周五 17 点执行。指定存放工作记录的目录，说明需要汇总的日期范围和输出文件名。

建议先手动执行一次。检查工作区权限、模型配置，并确保执行时间内电脑和客户端可用。`,
          `## Weekly review

In desktop schedules, set a Friday 5 pm task. Choose the folder with your work log, specify a date range and the name of the output file.

Run it manually once. Check folder permissions, model access and device availability.`,
        ),
      ],
      [
        t('账户与积分', 'Accounts & credits'),
        t(
          `## 网站账户

网站账户独立于桌面端。可在[账户设置](/portal/settings)修改昵称和密码。更换密码会登出其他设备。

## 套餐

个人版可保存 10 条任务，Pro 可保存 100 条。到期后原有任务继续保留，若超过个人版上限，需先删除部分任务才能新增。

可在[套餐与积分](/portal/pricing)领取试用或使用管理员发放的兑换码。本地服务不处理付款。`,
          `## Web account

The website uses its own accounts. Change your name and password in [Settings](/portal/settings). Changing your password signs other devices out.

## Plans

Personal holds 10 drafts. Pro holds 100. On expiry, existing drafts remain available. If you are above the limit, remove drafts before adding new ones.

Claim a trial or redeem an administrator code in [Plan & credits](/portal/pricing). No payments are processed.`,
        ),
      ],
    ];
function Docs() {
  const [i, set] = usePanel('guide', guides.length);
  return (
    <div className="wrap workspace docs">
      <aside className="sidebar">
        {guides.map(([label], n) => (
          <button key={label} aria-pressed={n === i} onClick={() => set(n)}>
            <BookOpenIcon />
            {label}
          </button>
        ))}
      </aside>
      <article className="content">
        <h1>{guides[i][0]}</h1>
        <Markdown>{guides[i][1]}</Markdown>
      </article>
    </div>
  );
}
function Download({ item }: { item: Release }) {
  return (
    <a className="button primary" href={'/api/download/' + item.id}>
      <ArrowDownTrayIcon />
      {t('下载', 'Download')} ·{' '}
      {(item.size / 1048576).toLocaleString(t('zh-CN', 'en'), { maximumFractionDigits: 1 })}&nbsp;MB
    </a>
  );
}
export default function Resources({ state }: PageProps) {
  if (isPages || path === routes.docs)
    return (
      <div className="subpage">
        <Docs />
      </div>
    );
  const log = path === routes.log;
  if (path !== routes.downloads && !log)
    return (
      <div className="subpage center">
        <h1>404</h1>
        <a className="link" href={routes.home}>
          {labels.home}
        </a>
      </div>
    );
  return (
    <div className="subpage">
      <div className="wrap download">
        <h1>{log ? labels.log : t('下载 WorkBot', 'Download WorkBot')}</h1>
        {!log && (
          <div className="platforms">
            {(Object.keys(Platform) as PlatformKey[]).map(p => {
              const r = state.releases.find(item => item.platform === p);
              return (
                <div key={p} className="card">
                  <ComputerDesktopIcon />
                  <h2>{Platform[p]}</h2>
                  {r ? (
                    <>
                      <p>v{r.version}</p>
                      <Download item={r} />
                      <p className="release-note">{en ? r.en : r.zh}</p>
                    </>
                  ) : (
                    <p>{t('暂无已发布的安装包', 'No build available yet')}</p>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {!log && <h2>{t('历史版本', 'Version history')}</h2>}
        {!state.releases.length && <p>{t('尚无发布记录。', 'No releases yet.')}</p>}
        {state.releases.map(r => (
          <article key={r.id} className="card">
            <div className="row spread flow">
              <strong>
                v{r.version} · {Platform[r.platform]}
              </strong>
              <small>{date(r.created)}</small>
            </div>
            <p>{en ? r.en : r.zh}</p>
            <Download item={r} />
          </article>
        ))}
        <a className="link" href={routes.docs}>
          {labels.docs}
        </a>
      </div>
    </div>
  );
}
