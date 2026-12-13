/* 开发者工具箱：工具注册表 + 调色板条目
 * 条目结构 { cat, label, tool, tab? }：同一工具可在多个分类下出现（tab 用于深链到模式/tab）。
 */
import json from './json.js';
import sql from './sql.js';
import base64 from './base64.js';
import urlcode from './urlcode.js';
import ts from './ts.js';
import uuid from './uuid.js';
import hash from './hash.js';
import regex from './regex.js';
import unicode from './unicode.js';
import datetime from './datetime.js';
import timezone from './timezone.js';
import datecalc from './datecalc.js';
import hexstr from './hexstr.js';
import htmlenc from './htmlenc.js';
import ascii from './ascii.js';
import radix from './radix.js';
import varname from './varname.js';
import units from './units.js';
import serial from './serial.js';
import uri from './uri.js';
import color from './color.js';
import gzip from './gzip.js';
import textproc from './textproc.js';
import diff from './diff.js';
import crontab from './crontab.js';
import checksum from './checksum.js';
import sqlparam from './sqlparam.js';
import httpcode from './httpcode.js';
import code from './code.js';
import websocket from './websocket.js';
import iplookup from './iplookup.js';
import ipcalc from './ipcalc.js';
import ipcalc6 from './ipcalc6.js';
import complement from './complement.js';
import armhex from './armhex.js';
import hmac from './hmac.js';
import aes from './aes.js';
import rsa from './rsa.js';
import jwt from './jwt.js';
import signverify from './signverify.js';
import rc4 from './rc4.js';
import des from './des.js';
import des3 from './des3.js';
import rabbit from './rabbit.js';
import sm4 from './sm4.js';
import sm3 from './sm3.js';
import sm2 from './sm2.js';
import bcrypt from './bcrypt.js';
import pinyin from './pinyin.js';
import random from './random.js';
import qr from './qr.js';
import qrdecode from './qrdecode.js';
import barcode from './barcode.js';
import appscaffold from './appscaffold.js';
import appdebug from './appdebug.js';

export const TOOLS = [
  json, sql, base64, urlcode, ts, uuid, hash, regex, unicode,
  datetime, timezone, datecalc, hexstr, htmlenc, ascii, radix, varname, units, serial, uri, color, gzip,
  textproc, diff, crontab, checksum, sqlparam, httpcode, code, websocket, iplookup, ipcalc, ipcalc6, complement, armhex,
  hmac, aes, rsa, jwt, signverify, rc4, des, des3, rabbit,
  sm4, sm3, sm2, bcrypt, pinyin, random, qr, qrdecode, barcode,
  appscaffold, appdebug,
];

export const toolById = (id) => TOOLS.find(t => t.id === id) || null;

export const CATS = ['常用', '应用开发', '加解密/签名', '校验', '编解码', '转换', '生成', '其他'];

export const ENTRIES = [
  /* 常用 */
  { cat: '常用', label: '哈希(hash)', tool: 'hash' },
  { cat: '常用', label: 'JSON工具', tool: 'json' },
  { cat: '常用', label: 'Base64', tool: 'base64' },
  { cat: '常用', label: 'URL编码', tool: 'urlcode' },
  { cat: '常用', label: '时间日期', tool: 'datetime' },
  { cat: '常用', label: '二维码', tool: 'qr' },
  { cat: '常用', label: '汉字转拼音', tool: 'pinyin' },
  { cat: '常用', label: 'IP地址查询', tool: 'iplookup' },
  { cat: '常用', label: '代码', tool: 'code' },
  { cat: '常用', label: 'Unicode', tool: 'unicode' },
  { cat: '常用', label: '文本处理', tool: 'textproc' },
  { cat: '常用', label: '随机字符生成', tool: 'random' },
  { cat: '常用', label: '文本比对', tool: 'diff' },

  /* 应用开发 */
  { cat: '应用开发', label: '应用脚手架', tool: 'appscaffold' },
  { cat: '应用开发', label: '应用调试', tool: 'appdebug' },

  /* 加解密/签名 */
  { cat: '加解密/签名', label: '哈希(hash)', tool: 'hash' },
  { cat: '加解密/签名', label: 'HMAC', tool: 'hmac' },
  { cat: '加解密/签名', label: 'AES - 加密', tool: 'aes', tab: 'enc' },
  { cat: '加解密/签名', label: 'AES - 解密', tool: 'aes', tab: 'dec' },
  { cat: '加解密/签名', label: 'DES - 加密', tool: 'des', tab: 'enc' },
  { cat: '加解密/签名', label: 'DES - 解密', tool: 'des', tab: 'dec' },
  { cat: '加解密/签名', label: 'Triple DES - 加密', tool: 'des3', tab: 'enc' },
  { cat: '加解密/签名', label: 'Triple DES - 解密', tool: 'des3', tab: 'dec' },
  { cat: '加解密/签名', label: 'RC4 - 加密', tool: 'rc4', tab: 'enc' },
  { cat: '加解密/签名', label: 'RC4 - 解密', tool: 'rc4', tab: 'dec' },
  { cat: '加解密/签名', label: 'Rabbit - 加密', tool: 'rabbit', tab: 'enc' },
  { cat: '加解密/签名', label: 'Rabbit - 解密', tool: 'rabbit', tab: 'dec' },
  { cat: '加解密/签名', label: 'SM2 - 加密', tool: 'sm2', tab: 'enc' },
  { cat: '加解密/签名', label: 'SM2 - 解密', tool: 'sm2', tab: 'dec' },
  { cat: '加解密/签名', label: 'SM2 - 签名', tool: 'sm2', tab: 'sign' },
  { cat: '加解密/签名', label: 'SM2 - 验签', tool: 'sm2', tab: 'verify' },
  { cat: '加解密/签名', label: 'SM4 - 加密', tool: 'sm4', tab: 'enc' },
  { cat: '加解密/签名', label: 'SM4 - 解密', tool: 'sm4', tab: 'dec' },
  { cat: '加解密/签名', label: 'SM3 哈希', tool: 'sm3' },
  { cat: '加解密/签名', label: 'RSA - 加密', tool: 'rsa', tab: 'enc' },
  { cat: '加解密/签名', label: 'RSA - 解密', tool: 'rsa', tab: 'dec' },
  { cat: '加解密/签名', label: '签名/验签', tool: 'signverify' },
  { cat: '加解密/签名', label: 'Base64 - 编码', tool: 'base64', tab: 'enc' },
  { cat: '加解密/签名', label: 'Base64 - 解码', tool: 'base64', tab: 'dec' },
  { cat: '加解密/签名', label: 'Bcrypt', tool: 'bcrypt' },

  /* 校验 */
  { cat: '校验', label: '签名/验签', tool: 'signverify' },
  { cat: '校验', label: '正则表达式', tool: 'regex' },
  { cat: '校验', label: '文本比对', tool: 'diff' },
  { cat: '校验', label: 'Crontab', tool: 'crontab' },
  { cat: '校验', label: 'Bcrypt', tool: 'bcrypt' },
  { cat: '校验', label: 'BCC/CRC/LRC - BCC', tool: 'checksum', tab: 'bcc' },
  { cat: '校验', label: 'BCC/CRC/LRC - CRC', tool: 'checksum', tab: 'crc' },
  { cat: '校验', label: 'BCC/CRC/LRC - LRC', tool: 'checksum', tab: 'lrc' },

  /* 编解码 */
  { cat: '编解码', label: 'Base64 - 编码', tool: 'base64', tab: 'enc' },
  { cat: '编解码', label: 'Base64 - 解码', tool: 'base64', tab: 'dec' },
  { cat: '编解码', label: 'URL编码 - 编码', tool: 'urlcode', tab: 'enc' },
  { cat: '编解码', label: 'URL编码 - 解码', tool: 'urlcode', tab: 'dec' },
  { cat: '编解码', label: 'Unicode - 编码', tool: 'unicode', tab: 'enc' },
  { cat: '编解码', label: 'Unicode - 解码', tool: 'unicode', tab: 'dec' },
  { cat: '编解码', label: 'JWT解码', tool: 'jwt' },
  { cat: '编解码', label: 'Hex/String - String => Hex', tool: 'hexstr', tab: 's2h' },
  { cat: '编解码', label: 'Hex/String - Hex => String', tool: 'hexstr', tab: 'h2s' },
  { cat: '编解码', label: 'Html编码', tool: 'htmlenc' },
  { cat: '编解码', label: 'GZIP - 编码/压缩', tool: 'gzip', tab: 'comp' },
  { cat: '编解码', label: 'GZIP - 解码/解压', tool: 'gzip', tab: 'dec' },

  /* 转换 */
  { cat: '转换', label: 'JSON工具', tool: 'json' },
  { cat: '转换', label: '汉字转拼音', tool: 'pinyin' },
  { cat: '转换', label: '进制转换', tool: 'radix' },
  { cat: '转换', label: '序列化', tool: 'serial' },
  { cat: '转换', label: '单位换算', tool: 'units' },
  { cat: '转换', label: '时间日期 - 时间戳', tool: 'ts' },
  { cat: '转换', label: '时间日期 - 时区', tool: 'timezone' },
  { cat: '转换', label: '时间日期 - 计算器', tool: 'datecalc' },
  { cat: '转换', label: 'ASCII', tool: 'ascii' },
  { cat: '转换', label: '变量名', tool: 'varname' },
  { cat: '转换', label: 'Hex/String - String => Hex', tool: 'hexstr', tab: 's2h' },
  { cat: '转换', label: 'Hex/String - Hex => String', tool: 'hexstr', tab: 'h2s' },
  { cat: '转换', label: 'ARM/HEX - ARM to HEX', tool: 'armhex', tab: 'a2h' },
  { cat: '转换', label: 'ARM/HEX - HEX to ARM', tool: 'armhex', tab: 'h2a' },
  { cat: '转换', label: 'Http请求代码', tool: 'httpcode' },
  { cat: '转换', label: '颜色', tool: 'color' },
  { cat: '转换', label: 'Uri解析', tool: 'uri' },
  { cat: '转换', label: 'SQL格式化', tool: 'sql' },

  /* 生成 */
  { cat: '生成', label: '二维码 - 生成', tool: 'qr', tab: 'gen' },
  { cat: '生成', label: '二维码 - 解析', tool: 'qrdecode' },
  { cat: '生成', label: '条形码', tool: 'barcode' },
  { cat: '生成', label: '随机字符生成', tool: 'random' },
  { cat: '生成', label: 'UUID生成', tool: 'uuid' },
  { cat: '生成', label: '原码/反码/补码', tool: 'complement' },
  { cat: '生成', label: 'IP网络计算器 - IPv4', tool: 'ipcalc' },
  { cat: '生成', label: 'IP网络计算器 - IPv6', tool: 'ipcalc6' },
  { cat: '生成', label: 'SQL参数填充', tool: 'sqlparam' },
  { cat: '生成', label: 'Http请求代码', tool: 'httpcode' },

  /* 其他 */
  { cat: '其他', label: 'IP地址查询', tool: 'iplookup' },
  { cat: '其他', label: '代码 - 格式化', tool: 'code', tab: 'format' },
  { cat: '其他', label: '代码 - 运行', tool: 'code', tab: 'run' },
  { cat: '其他', label: 'Websocket', tool: 'websocket' },
  { cat: '其他', label: '单位换算', tool: 'units' },
  { cat: '其他', label: '文本处理', tool: 'textproc' },
];