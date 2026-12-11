<script setup lang="ts">
import { computed } from 'vue'

// 长正文只在限定高度的滚动区内按实际段落渲染，不再把操作按钮推到全文末尾。
const props = withDefaults(defineProps<{
  text: string
  testid?: string
  ariaLabel?: string
  compact?: boolean
}>(), { testid: 'received-body-scroll', ariaLabel: '实收正文', compact: false })

const paragraphs = computed(() => props.text.split(/\r\n|\r|\n/))
</script>

<template>
  <div
    class="body-scroll"
    :class="{ 'body-scroll-compact': compact }"
    :data-testid="props.testid"
    role="region"
    :aria-label="props.ariaLabel"
    tabindex="0"
  >
    <p
      v-for="(line, index) in paragraphs"
      :key="index"
      class="received-paragraph"
      :class="{ 'paragraph-blank': line.length === 0 }"
    >{{ line.length === 0 ? ' ' : line }}</p>
  </div>
</template>

<style scoped>
.body-scroll {
  max-height: clamp(150px, 32vh, 340px);
  overflow-y: auto;
  overscroll-behavior: contain;
  border: 1px solid var(--border, #d8e0e5);
  border-radius: 0.5rem;
  background: #fff;
  padding: 0.6rem 0.8rem;
  -webkit-overflow-scrolling: touch;
}
.body-scroll-compact { max-height: clamp(120px, 24vh, 240px); }
.received-paragraph {
  margin: 0 0 0.55rem;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  line-height: 1.7;
  font-size: 14px;
}
.received-paragraph:last-child { margin-bottom: 0; }
.paragraph-blank { margin-bottom: 0.55rem; min-height: 1em; }
</style>
