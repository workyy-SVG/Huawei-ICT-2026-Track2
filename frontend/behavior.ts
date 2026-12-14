export type BehaviorInput = {
 filename: string
 source: string
 before: 'off' | 'warn' | 'error'
 after: BehaviorInput['before']
}
type Diagnostic = {line: number; column: number; ruleId: string | null; severity: number; message: string; fatal?: boolean}
type Check = {version: string; rule: BehaviorInput['before']; errors: number; warnings: number; messages: Diagnostic[]}
export type BehaviorResult = {
 kind: 'behavior'
 id: string
 time: string
 filename: string
 sha256: string
 checks: Check[]
 conclusion: string
}
const renderFrame = () => new Promise<void>(resolve => setTimeout(resolve, 0))
export async function runBehavior(input: BehaviorInput, progress: (step: string) => void): Promise<BehaviorResult> {
 const id = crypto.randomUUID()
 const bytes = new TextEncoder().encode(input.source)
 if (bytes.length > 128 * 1024) throw Error('JavaScript 源码最多 128 KB')
 const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), byte => byte.toString(16).padStart(2, '0')).join('')
 const summarize = (version: string, rule: BehaviorInput['before'], messages: Diagnostic[]): Check => ({
  version, rule, messages, errors: messages.filter(message => message.severity === 2).length,
  warnings: messages.filter(message => message.severity === 1).length
 })
 const sourceType = input.filename.toLowerCase().endsWith('.cjs') ? 'script' as const : 'module' as const
 progress('正在运行 ESLint 8…')
 const legacy = new (await import('eslint-linter-browserify')).Linter()
 await renderFrame()
 const before = summarize(legacy.version, input.before, legacy.verify(input.source, {
  parserOptions: {ecmaVersion: 'latest', sourceType}, rules: {'no-debugger': input.before}
 }, {allowInlineConfig: false}))
 progress('正在运行 ESLint 9…')
 const current = new (await import('eslint9')).Linter({configType: 'eslintrc'})
 await renderFrame()
 const after = summarize(current.version, input.after, current.verify(input.source, {
  parserOptions: {ecmaVersion: 'latest', sourceType}, rules: {'no-debugger': input.after}
 }, {allowInlineConfig: false}))
 const conclusion = [before, after].some(check => check.messages.some(message => message.fatal))
  ? '源码解析失败，请根据上方的行列位置修正后重试。'
  : before.errors === after.errors && before.warnings === after.warnings
   ? '本次源码的 no-debugger 诊断数量一致。'
   : '本次源码的 no-debugger 诊断发生变化，请查看上方错误和警告数量。'
 return {kind: 'behavior', id, time: new Date().toISOString(), filename: input.filename, sha256, checks: [before, after], conclusion}
}
