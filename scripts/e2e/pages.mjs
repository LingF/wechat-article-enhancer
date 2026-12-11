/** 测试用页面内容（假公众号页），供 https mock 与 http e2e 服务器复用。 */

export const longArticle = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>为什么读长文要有目录 - 微信公众号</title>
<style>body{margin:0;background:#f7f7f7;font-family:-apple-system,"PingFang SC",sans-serif}
.paper{max-width:677px;margin:0 auto;background:#fff;padding:32px 20px 80px}
h1{font-size:24px;line-height:1.4;margin:0 0 8px}#js_name{color:#576b95;font-size:15px;margin-bottom:24px}
h2{font-size:20px;margin:36px 0 12px}h3{font-size:17px;margin:28px 0 10px}
p{font-size:16px;line-height:1.9;color:#333;margin:0 0 14px}</style></head>
<body><div class="paper">
<h1 id="activity-name">为什么读长文要有目录</h1>
<div id="js_name">认知实验室</div>
<div id="js_content">
<p>移动端阅读长文的痛点从来不是文字太多，而是缺少结构感。你翻到第三屏，已经忘了作者在论证什么。</p>
<h2>一、目录解决的是注意力预算问题</h2>
<p>人的工作记忆有限，长文阅读本质是在有限注意力里做取舍。目录把「读到哪、还剩多少」显式化，读者可以主动分配注意力，而不是被段落推着走。</p>
<p>这也是为什么专业出版物几乎都带目录：它不是为了索引，而是为了让人先建立整体结构，再决定投入深度。</p>
<h3>1.1 结构先于细节</h3>
<p>先看到骨架，再读血肉，理解成本会显著下降。研究显示，带有明确小标题的说明文，读者的回忆准确率高出约两成。</p>
<h3>1.2 目录降低放弃率</h3>
<p>当读者知道自己距离结论还有多远，中途放弃的概率会下降。目录是一种进度条。</p>
<h2>二、公众号文章的先天缺陷</h2>
<p>公众号排版以「滚动流」为核心，作者很少使用标题层级，编辑也不鼓励复杂排版，于是文章天然是平的。</p>
<p><strong>结果就是：长文读起来像一条没有路标的隧道。</strong></p>
<h3>2.1 标题被排版吃掉</h3>
<p>很多作者把标题写成加粗段落，视觉上成立，语义上丢失，机器无法识别为章节。</p>
<h2>三、分享图片是二次传播的载体</h2>
<p>读者读完愿意转发，通常需要一张能独立成立的图片：标题、核心观点、原文入口。这三样东西决定了一张图能否在群里被理解。</p>
<h3>3.1 核心观点必须被压缩</h3>
<p>一百字以内是群里阅读的上限。超过这个长度，图片就变成了截图，而截图不会被认真读。</p>
<h2>四、把两件事放在一起</h2>
<p>导航解决「读进去」，分享图解决「传出去」。两者都依赖同一个前提：先把文章的结构化信息抽出来。</p>
<p>点击上方蓝字关注我们</p>
<p>（完）</p>
</div></div></body></html>`;

export const pureImage = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>一组图 - 微信公众号</title>
<style>body{margin:0;background:#f7f7f7;font-family:-apple-system,sans-serif}
.paper{max-width:677px;margin:0 auto;background:#fff;padding:32px 20px}
#js_content img{display:block;width:100%;margin:0 0 8px;background:#dde3ec;height:220px}
</style></head><body><div class="paper">
<h1 id="activity-name">一组图</h1><div id="js_name">视觉日记</div>
<div id="js_content"><img src="about:blank" alt=""><img src="about:blank" alt=""><img src="about:blank" alt=""></div>
</div></body></html>`;

export const pureText = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>流水账 - 微信公众号</title>
<style>body{margin:0;background:#f7f7f7;font-family:-apple-system,sans-serif}
.paper{max-width:677px;margin:0 auto;background:#fff;padding:32px 20px}
p{font-size:16px;line-height:1.9;color:#333}</style></head><body><div class="paper">
<h1 id="activity-name">流水账</h1><div id="js_name">随手写</div>
<div id="js_content"><p>${'今天没有小标题，只有很长很长的连续叙述。'.repeat(40)}</p></div>
</div></body></html>`;

export function pickPage(pathname) {
  if (pathname.startsWith('/s/pure-image') || pathname.startsWith('/pure-image')) return pureImage;
  if (pathname.startsWith('/s/pure-text') || pathname.startsWith('/pure-text')) return pureText;
  return longArticle;
}