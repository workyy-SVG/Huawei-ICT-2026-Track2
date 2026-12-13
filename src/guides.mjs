export const guideTopics = Object.freeze(['flat-config', 'file-ignored', 'rule-disabled', 'rule-missing', 'rule-severity-changed']);
const configuration = 'https://eslint.org/docs/v9.x/use/configure/configuration-files';
const migration = 'https://eslint.org/docs/v9.x/use/configure/migration-guide';
const guides = {
  'flat-config': { title: 'ESLint 9 flat config migration', url: migration, note: '核对旧版配置是否已迁移，以及原 CI 命令是否仍适用。' },
  'file-ignored': { title: 'ESLint 9 configuration file matching', url: configuration, note: '检查全局忽略与配置对象的 files/ignores，结合目标路径的实际诊断判断。' },
  'rule-disabled': { title: 'ESLint rule disabled', url: configuration, note: '规则已显式设为 off，核实最终等级及覆盖顺序，不扩大文件范围。' },
  'rule-missing': { title: 'ESLint 9 matching and configuration objects', url: configuration, note: '核对适用的 files 模式与覆盖顺序，用 --print-config 确认目标规则。' },
  'rule-severity-changed': { title: 'ESLint 9 rule configuration', url: 'https://eslint.org/docs/v9.x/use/configure/rules', note: '核对 off、warn、error 的实际级别与冻结契约，不根据退出码单独判断。' }
};

export function searchMigrationGuides({ from_major, to_major, topic }) {
  if (from_major !== 8 || to_major !== 9 || !guideTopics.includes(topic)) {
    throw new Error('Only curated ESLint 8 to 9 topics are supported');
  }
  return { from_major, to_major, topic, source: 'curated-official-docs', results: [guides[topic]] };
}
