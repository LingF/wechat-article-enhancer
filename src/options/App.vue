<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { MSG } from '../shared/messages';
import type { Response, SaveSettingsPatch } from '../shared/messages';
import type { PublicSettings } from '../shared/types';
import { originPatternFor, validateBaseUrl, validateModel } from '../shared/settings';

const baseURL = ref('');
const model = ref('');
const apiKey = ref('');
const sidebarEnabled = ref(true);
const hasKey = ref(false);
const loading = ref(true);
const saving = ref(false);
const notice = ref<{ kind: 'ok' | 'error'; text: string } | null>(null);

async function send<T>(message: unknown): Promise<Response<T>> {
  try {
    const response: unknown = await chrome.runtime.sendMessage(message);
    if (typeof response === 'object' && response !== null && 'ok' in response) {
      return response as Response<T>;
    }
    return { ok: false, error: { code: 'E_UNKNOWN', message: '背景页没有返回有效响应。' } };
  } catch (error) {
    return {
      ok: false,
      error: { code: 'E_UNKNOWN', message: error instanceof Error ? error.message : '消息发送失败。' },
    };
  }
}

onMounted(async () => {
  const response = await send<PublicSettings>({ type: MSG.GET_SETTINGS });
  if (response.ok) {
    baseURL.value = response.data.baseURL;
    model.value = response.data.model;
    hasKey.value = response.data.hasKey;
    sidebarEnabled.value = response.data.sidebarEnabled;
  } else {
    notice.value = { kind: 'error', text: response.error.message };
  }
  loading.value = false;
});

async function save(): Promise<void> {
  notice.value = null;

  const urlCheck = validateBaseUrl(baseURL.value);
  if (!urlCheck.ok) {
    notice.value = { kind: 'error', text: urlCheck.message ?? '模型地址不合法。' };
    return;
  }
  const modelCheck = validateModel(model.value);
  if (!modelCheck.ok) {
    notice.value = { kind: 'error', text: modelCheck.message ?? '模型名不合法。' };
    return;
  }
  const pattern = originPatternFor(baseURL.value);
  if (!pattern) {
    notice.value = { kind: 'error', text: '无法从模型地址推导权限范围。' };
    return;
  }

  saving.value = true;
  try {
    // 必须在用户手势内直接请求，已授权时不会弹窗。
    const granted = await chrome.permissions.request({ origins: [pattern] });
    if (!granted) {
      notice.value = { kind: 'error', text: '未授权访问该模型地址，扩展无法发起请求。' };
      return;
    }

    const patch: SaveSettingsPatch = {
      baseURL: baseURL.value.trim(),
      model: model.value.trim(),
      sidebarEnabled: sidebarEnabled.value,
    };
    if (apiKey.value.trim().length > 0) patch.apiKey = apiKey.value.trim();

    const response = await send<PublicSettings>({ type: MSG.SAVE_SETTINGS, patch });
    if (!response.ok) {
      notice.value = { kind: 'error', text: response.error.message };
      return;
    }
    hasKey.value = response.data.hasKey;
    apiKey.value = '';
    notice.value = { kind: 'ok', text: '已保存。打开新的公众号文章即可生效。' };
  } finally {
    saving.value = false;
  }
}

async function clearKey(): Promise<void> {
  const response = await send<PublicSettings>({
    type: MSG.SAVE_SETTINGS,
    patch: { baseURL: baseURL.value, model: model.value, apiKey: null },
  });
  if (response.ok) {
    hasKey.value = response.data.hasKey;
    apiKey.value = '';
    notice.value = { kind: 'ok', text: '已清除 API Key。' };
  } else {
    notice.value = { kind: 'error', text: response.error.message };
  }
}
</script>

<template>
  <main class="page">
    <h1>公众号文章阅读助手</h1>
    <p class="hint">
      侧边栏章节导航对所有公众号文章生效；「生成核心观点」会把文章正文（最多 8000 字）发送到你配置的模型服务。
    </p>

    <div v-if="loading" class="card">读取中…</div>

    <form v-else class="card" @submit.prevent="save">
      <label class="field">
        <span class="label">模型地址（OpenAI 兼容）</span>
        <input v-model="baseURL" type="url" spellcheck="false" placeholder="https 地址，通常以 /v1 结尾" />
      </label>

      <label class="field">
        <span class="label">模型名</span>
        <input v-model="model" type="text" spellcheck="false" placeholder="deepseek-v4.1-flash-1017" />
      </label>

      <label class="field">
        <span class="label">
          API Key
          <em v-if="hasKey" class="badge">已保存</em>
        </span>
        <input
          v-model="apiKey"
          type="password"
          autocomplete="off"
          spellcheck="false"
          :placeholder="hasKey ? '留空则保留当前 Key' : '粘贴 API Key'"
        />
      </label>

      <label class="switch">
        <input v-model="sidebarEnabled" type="checkbox" />
        <span>在公众号文章页显示侧边栏</span>
      </label>

      <div class="actions">
        <button type="submit" :disabled="saving">{{ saving ? '保存中…' : '保存' }}</button>
        <button v-if="hasKey" type="button" class="ghost" :disabled="saving" @click="clearKey">
          清除 API Key
        </button>
      </div>

      <p v-if="notice" class="notice" :class="notice.kind">{{ notice.text }}</p>
    </form>

    <p class="foot">
      缓存：同一文章成功生成后 24 小时内不会重复请求；失败不写入缓存，也不会降级为本地摘要。
    </p>
  </main>
</template>

<style>
:root {
  color-scheme: light;
}

body {
  margin: 0;
  background: #f5f7fb;
  font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif;
  color: #16181d;
}

.page {
  max-width: 640px;
  margin: 48px auto;
  padding: 0 20px 48px;
}

h1 {
  font-size: 20px;
  margin: 0 0 8px;
}

.hint,
.foot {
  font-size: 13px;
  color: #6b7280;
  line-height: 1.6;
}

.card {
  background: #fff;
  border: 1px solid #e8eaef;
  border-radius: 12px;
  padding: 20px;
  margin-top: 16px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.label {
  font-size: 13px;
  font-weight: 600;
  color: #374151;
}

.badge {
  font-style: normal;
  font-weight: 500;
  font-size: 11px;
  color: #067647;
  background: #ecfdf3;
  border: 1px solid #abefc6;
  border-radius: 999px;
  padding: 1px 8px;
  margin-left: 6px;
}

input[type='url'],
input[type='text'],
input[type='password'] {
  border: 1px solid #dfe4ec;
  border-radius: 8px;
  padding: 9px 10px;
  font-size: 13px;
  outline: none;
}

input:focus {
  border-color: #2f6fed;
  box-shadow: 0 0 0 3px rgba(47, 111, 237, 0.12);
}

.switch {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: #374151;
}

.actions {
  display: flex;
  gap: 10px;
}

button {
  appearance: none;
  border: 1px solid transparent;
  border-radius: 8px;
  padding: 9px 16px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  background: #2f6fed;
  color: #fff;
}

button:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

button.ghost {
  background: #fff;
  color: #b42318;
  border-color: #fde3e0;
}

.notice {
  font-size: 13px;
  border-radius: 8px;
  padding: 8px 10px;
  margin: 0;
}

.notice.ok {
  color: #067647;
  background: #ecfdf3;
  border: 1px solid #abefc6;
}

.notice.error {
  color: #b42318;
  background: #fef3f2;
  border: 1px solid #fde3e0;
}
</style>