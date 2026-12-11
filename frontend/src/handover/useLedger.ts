import { onMounted, onUnmounted, shallowRef, ref } from 'vue'
import { readLedger, type Ledger } from './ledger'

// 全页共享同一份台账快照：任一组件执行动作后刷新，同页其它面板立即同步。
const sharedLedger = shallowRef<Ledger>({ version: 1, materials: [], handovers: [], events: [], checks: [], recounts: [] })
let listeners = 0

export function useLedger() {
  const ledger = sharedLedger
  const error = ref('')
  const notice = ref('')
  function refresh() {
    try { ledger.value = readLedger() }
    catch (cause) { error.value = cause instanceof Error ? cause.message : '无法读取交接台账' }
  }
  function run<T>(operation: () => T, message: string): T | undefined {
    notice.value = ''
    error.value = ''
    try {
      const value = operation()
      refresh()
      if (!error.value) notice.value = message
      return value
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '交接办理失败'
    }
  }
  function onStorage() { refresh() }
  onMounted(() => {
    refresh()
    if (listeners === 0) window.addEventListener('storage', onStorage)
    listeners += 1
  })
  onUnmounted(() => {
    listeners -= 1
    if (listeners === 0) window.removeEventListener('storage', onStorage)
  })
  return { ledger, notice, error, refresh, run }
}
