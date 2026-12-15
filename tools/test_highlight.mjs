/* 语法高亮引擎专项测试 */
import { highlight, langOf, langLabel } from '../src/apps/editor/highlight.js';

let fail = 0;
function check(name, cond) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}`);
  if (!cond) process.exitCode = 1, fail++;
}

/* langOf */
check('langOf: app.js → js', langOf('src/apps/main.js') === 'js');
check('langOf: settings.json → json', langOf('/system/settings.json') === 'json');
check('langOf: style.css → css', langOf('a/b/style.css') === 'css');
check('langOf: index.html → html', langOf('index.html') === 'html');
check('langOf: 指南.md → md', langOf('/home/文档/NovaOS 指南.md') === 'md');
check('langOf: 笔记.txt → null（纯文本不高亮）', langOf('笔记.txt') === null);
check('langLabel: js', langLabel('js') === 'JavaScript');
check('langOf: Main.java → java', langOf('src/Main.java') === 'java' && langLabel('java') === 'Java');
check('langOf: build.gradle → java / app.kt → kotlin', langOf('build.gradle') === 'java' && langOf('app.kt') === 'kotlin' && langLabel('kotlin') === 'Kotlin');
check('langOf: Python / SQL / Shell / YAML / Vue', langOf('tool.py') === 'py' && langOf('q.sql') === 'sql' && langOf('run.sh') === 'sh' && langOf('application.yml') === 'yaml' && langOf('App.vue') === 'html');
check('Java 高亮：关键字/字符串/数字', highlight('public class A { int n = 12; String s = "x"; }', 'java').includes('tok-kw') && highlight('int n = 12;', 'java').includes('tok-num'));
check('Python 高亮：def 与注释', highlight('def add(a, b): # sum\n    return a + b', 'py').includes('tok-kw') && highlight('# hi', 'py').includes('tok-cmt'));
check('SQL 高亮：SELECT/字符串', highlight("select * from t where name = 'a'", 'sql').includes('tok-kw') && highlight("select 'a'", 'sql').includes('tok-str'));
check('新语言高亮：输出文本不丢字且已转义', highlight('const 中文 = "<x>";', 'java').replace(/<[^>]+>/g, '') === 'const 中文 = "&lt;x&gt;";');

/* HTML 转义（安全关键） */
const xss = highlight('<script>alert("x")&</script>', 'html');
check('高亮：HTML 特殊字符被转义', !/[<>&](?!amp;|lt;|gt;)/.test(xss.replace(/<(\/)?(span|mark)[^>]*>/g, '')) || xss.includes('&lt;script'));
check('高亮：无原始 <script> 注入', !xss.includes('<script'));

/* JS token 类 */
const js = highlight('const x = 42; // 注释\nfoo("hi")', 'js');
check('JS：关键字标为 tok-kw', js.includes('tok-kw') && js.includes('>const<'));
check('JS：数字标为 tok-num', js.includes('tok-num') && js.includes('>42<'));
check('JS：注释标为 tok-cmt', js.includes('tok-cmt') && js.includes('注释'));
check('JS：字符串标为 tok-str', js.includes('tok-str') && js.includes('hi'));
check('JS：函数名标为 tok-fn', js.includes('tok-fn') && js.includes('foo'));

/* JSON key/值区分 */
const json = highlight('{"name": "NovaOS", "n": 5, "ok": true}', 'json');
check('JSON：键名 tok-key', json.includes('tok-key') && json.includes('name'));
check('JSON：布尔 tok-kw', json.includes('tok-kw') && json.includes('true'));

/* 中文内容不乱码 */
const cn = highlight('const 中文 = "你好世界";', 'js');
check('JS：中文标识符与字符串保留', cn.includes('中文') && cn.includes('你好世界'));

/* CSS/HTML/MD 冒烟 */
check('CSS：注释 tok-cmt', highlight('/* hi */ body { color: red; }', 'css').includes('tok-cmt'));
check('HTML：标签 tok-tag', highlight('<div class="x">y</div>', 'html').includes('tok-tag'));
check('MD：标题 tok-key', highlight('# 标题\n正文', 'md').includes('tok-key'));

/* 纯文本/未知语言：仅转义 */
check('纯文本：不高亮不报错', highlight('hello <world>', null) === 'hello &lt;world&gt;');

/* 一致性：去掉所有标签后与原文一致（无丢字） */
const src = 'const a = 1; /* c */ let s = "x";\nfunction f() { return [1,2,3]; }';
const strip = highlight(src, 'js').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
check('高亮：还原后与源文本一致（无丢字）', strip === src);

console.log(fail === 0 ? '\nHIGHLIGHT 测试全部通过' : `\n${fail} 项失败`);
process.exit(fail === 0 ? 0 : 1);
