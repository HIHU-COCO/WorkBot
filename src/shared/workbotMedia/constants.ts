export const WorkBotMediaIpc = {
  List: 'workbotMedia:list',
  Create: 'workbotMedia:create',
  Cancel: 'workbotMedia:cancel',
  Preview: 'workbotMedia:preview',
  Save: 'workbotMedia:save',
} as const;
export type WorkBotMediaIpc = typeof WorkBotMediaIpc[keyof typeof WorkBotMediaIpc];
