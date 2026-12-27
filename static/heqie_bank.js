// Original MIT-licensed curated tactical heqie puzzles (6 topics, 100 puzzles).
// Generated deterministically by scripts/build_heqie_bank.mjs and verified against heqie_engine.js.
import { analyzeDiscards, enrichGoodShape } from './heqie_engine.js';

export const FOCUS_LABELS = {
  ukeire: '最大进张',
  good_shape: '好形率优先',
  dora_yaku: '留宝留赤',
  wait_choice: '听口宽度优先',
};

export const HEQIE_TOPICS = [
  {
    "key": "isolated",
    "label": "孤张与搭子取舍",
    "shortLabel": "孤张搭子",
    "count": 18,
    "focusLabel": "最大进张"
  },
  {
    "key": "complex",
    "label": "复合形与多面听",
    "shortLabel": "复合形",
    "count": 18,
    "focusLabel": "最大进张"
  },
  {
    "key": "good_shape",
    "label": "一向听好形率",
    "shortLabel": "好形率",
    "count": 18,
    "focusLabel": "好形率优先"
  },
  {
    "key": "pair_head",
    "label": "雀头固定与对子",
    "shortLabel": "雀头对子",
    "count": 16,
    "focusLabel": "最大进张"
  },
  {
    "key": "dora_yaku",
    "label": "宝牌与役牌取舍",
    "shortLabel": "宝牌役牌",
    "count": 15,
    "focusLabel": "留宝留赤"
  },
  {
    "key": "wait_choice",
    "label": "听牌选张与立直",
    "shortLabel": "听牌选张",
    "count": 15,
    "focusLabel": "听口宽度优先"
  }
];

export const HEQIE_BANK = [
  { id: "iso-01", topic: "isolated", topicLabel: "孤张与搭子取舍", focus: "ukeire", hand: ["7m","8m","3s","4s","6s","6s","7s","7s","8s","8s","9s","W","W","W"], doraIndicator: "8s", expected: "6s", bestDiscards: ["6s","9s"], tip: "当前 1向听，拆舍低效张 6索（或 9索）可锁定最大进张 28 枚，避免搭子超载或冗余。" },
  { id: "iso-02", topic: "isolated", topicLabel: "孤张与搭子取舍", focus: "ukeire", hand: ["3m","4m","7m","7m","9m","9m","5p","5p","5pr","6p","8p","4s","4s","E"], doraIndicator: "F", expected: "E", bestDiscards: ["E"], tip: "当前 2向听，拆舍低效张 东可锁定最大进张 34 枚，避免搭子超载或冗余。" },
  { id: "iso-03", topic: "isolated", topicLabel: "孤张与搭子取舍", focus: "ukeire", hand: ["1m","3m","5m","7m","5p","5p","5pr","6p","6p","7p","7p","8p","F","F"], doraIndicator: "N", expected: "1m", bestDiscards: ["1m","7m"], tip: "当前 1向听，拆舍低效张 1万（或 7万）可锁定最大进张 14 枚，避免搭子超载或冗余。" },
  { id: "iso-04", topic: "isolated", topicLabel: "孤张与搭子取舍", focus: "ukeire", hand: ["2m","2m","4m","4m","9m","9m","2p","2p","2p","3p","6p","7p","4s","6s"], doraIndicator: "8p", expected: "3p", bestDiscards: ["3p"], tip: "当前 2向听，拆舍低效张 3筒可锁定最大进张 33 枚，避免搭子超载或冗余。" },
  { id: "iso-05", topic: "isolated", topicLabel: "孤张与搭子取舍", focus: "ukeire", hand: ["1m","3m","5m","6m","6m","7m","7m","8m","8m","9m","3p","4p","6s","8s"], doraIndicator: "3s", expected: "1m", bestDiscards: ["1m","3m","6m","8m","9m","6s","8s"], tip: "当前 2向听，拆舍低效张 1万（或 3万/6万）可锁定最大进张 43 枚，避免搭子超载或冗余。" },
  { id: "iso-06", topic: "isolated", topicLabel: "孤张与搭子取舍", focus: "ukeire", hand: ["7m","8m","1p","2p","3p","3p","3p","4p","5p","5p","5pr","6p","7p","7p"], doraIndicator: "3s", expected: "3p", bestDiscards: ["3p"], tip: "当前 1向听，拆舍低效张 3筒可锁定最大进张 30 枚，避免搭子超载或冗余。" },
  { id: "iso-07", topic: "isolated", topicLabel: "孤张与搭子取舍", focus: "ukeire", hand: ["3m","3m","4m","4m","5m","5mr","6m","4p","5pr","5s","5s","5sr","7s","9s"], doraIndicator: "8p", expected: "3m", bestDiscards: ["3m","6m"], tip: "当前 1向听，拆舍低效张 3万（或 6万）可锁定最大进张 28 枚，避免搭子超载或冗余。" },
  { id: "iso-08", topic: "isolated", topicLabel: "孤张与搭子取舍", focus: "ukeire", hand: ["6m","7m","7m","8m","8m","1p","2p","3p","3p","4p","4s","6s","7s","9s"], doraIndicator: "5s", expected: "4s", bestDiscards: ["4s","9s"], tip: "当前 2向听，拆舍低效张 4索（或 9索）可锁定最大进张 46 枚，避免搭子超载或冗余。" },
  { id: "iso-09", topic: "isolated", topicLabel: "孤张与搭子取舍", focus: "ukeire", hand: ["2m","3m","2p","3p","3p","3p","3p","5p","6p","7p","7p","9p","4s","6s"], doraIndicator: "E", expected: "3p", bestDiscards: ["3p"], tip: "当前 2向听，拆舍低效张 3筒可锁定最大进张 44 枚，避免搭子超载或冗余。" },
  { id: "iso-10", topic: "isolated", topicLabel: "孤张与搭子取舍", focus: "ukeire", hand: ["1m","1m","1m","6m","7m","7m","7m","7m","1p","2p","3p","3p","7s","9s"], doraIndicator: "3s", expected: "3p", bestDiscards: ["3p"], tip: "当前 1向听，拆舍低效张 3筒可锁定最大进张 21 枚，避免搭子超载或冗余。" },
  { id: "iso-11", topic: "isolated", topicLabel: "孤张与搭子取舍", focus: "ukeire", hand: ["4m","5m","7m","7m","7m","8m","5p","5pr","6p","7p","7p","5sr","7s","9s"], doraIndicator: "7m", expected: "8m", bestDiscards: ["8m","9s"], tip: "当前 2向听，拆舍低效张 8万（或 9索）可锁定最大进张 46 枚，避免搭子超载或冗余。" },
  { id: "iso-12", topic: "isolated", topicLabel: "孤张与搭子取舍", focus: "ukeire", hand: ["7m","8m","2p","3p","6p","6p","6p","6p","7p","1s","2s","2s","3s","3s"], doraIndicator: "C", expected: "6p", bestDiscards: ["6p"], tip: "当前 2向听，拆舍低效张 6筒可锁定最大进张 50 枚，避免搭子超载或冗余。" },
  { id: "iso-13", topic: "isolated", topicLabel: "孤张与搭子取舍", focus: "ukeire", hand: ["2m","2m","4m","7m","9m","9m","3p","5p","8p","1s","2s","3s","3s","N"], doraIndicator: "1m", expected: "N", bestDiscards: ["N"], tip: "3 向听配牌阶段优先清理孤张 北，保留最高关联度搭子，总有效进张 70 枚。" },
  { id: "iso-14", topic: "isolated", topicLabel: "孤张与搭子取舍", focus: "ukeire", hand: ["3m","5m","7m","8m","2p","2p","3p","4p","4p","3s","4s","4s","5s","5sr"], doraIndicator: "2m", expected: "3m", bestDiscards: ["3m","5m","8m"], tip: "当前 2向听，拆舍低效张 3万（或 5万/8万）可锁定最大进张 47 枚，避免搭子超载或冗余。" },
  { id: "iso-15", topic: "isolated", topicLabel: "孤张与搭子取舍", focus: "ukeire", hand: ["3m","3m","4m","4m","7m","8m","1s","6s","7s","8s","W","W","C","C"], doraIndicator: "N", expected: "1s", bestDiscards: ["1s"], tip: "当前 2向听，拆舍低效张 1索可锁定最大进张 39 枚，避免搭子超载或冗余。" },
  { id: "iso-16", topic: "isolated", topicLabel: "孤张与搭子取舍", focus: "ukeire", hand: ["2m","2m","4m","4m","8m","8m","5p","2s","4s","4s","5sr","6s","7s","9s"], doraIndicator: "N", expected: "5p", bestDiscards: ["5p"], tip: "当前 2向听，拆舍低效张 5筒可锁定最大进张 35 枚，避免搭子超载或冗余。" },
  { id: "iso-17", topic: "isolated", topicLabel: "孤张与搭子取舍", focus: "ukeire", hand: ["2m","3m","5m","5m","5mr","6m","8m","4p","5p","6p","6p","7p","6s","7s"], doraIndicator: "7m", expected: "8m", bestDiscards: ["8m"], tip: "当前 2向听，拆舍低效张 8万可锁定最大进张 53 枚，避免搭子超载或冗余。" },
  { id: "iso-18", topic: "isolated", topicLabel: "孤张与搭子取舍", focus: "ukeire", hand: ["1m","4m","4m","5m","5m","6m","8m","6p","7p","2s","4s","5s","7s","E"], doraIndicator: "7s", expected: "1m", bestDiscards: ["1m","8m","E"], tip: "3 向听配牌阶段优先清理孤张 1万（或 8万/东），保留最高关联度搭子，总有效进张 54 枚。" },
  { id: "cpx-01", topic: "complex", topicLabel: "复合形与多面听", focus: "ukeire", hand: ["1p","1p","4p","4p","5p","5pr","4s","5s","5s","6s","6s","6s","7s","8s"], doraIndicator: "8p", expected: "6s", bestDiscards: ["6s"], tip: "保留核心复合形（中膨/四连/亚两面）的弹性，切 6索保持 1向听最大进张 23 枚。" },
  { id: "cpx-02", topic: "complex", topicLabel: "复合形与多面听", focus: "ukeire", hand: ["2p","2p","3p","3p","3p","3p","4p","5p","6p","6p","7p","7p","3s","4s"], doraIndicator: "3s", expected: "2p", bestDiscards: ["2p"], tip: "保留核心复合形（中膨/四连/亚两面）的弹性，切 2筒保持 1向听最大进张 31 枚。" },
  { id: "cpx-03", topic: "complex", topicLabel: "复合形与多面听", focus: "ukeire", hand: ["4m","5m","5m","6m","7m","8m","8m","8m","2p","3p","6p","8p","6s","8s"], doraIndicator: "N", expected: "5m", bestDiscards: ["5m"], tip: "保留核心复合形（中膨/四连/亚两面）的弹性，切 5万保持 2向听最大进张 51 枚。" },
  { id: "cpx-04", topic: "complex", topicLabel: "复合形与多面听", focus: "ukeire", hand: ["7m","8m","2p","2p","2p","2p","3p","3p","4p","4p","5p","6p","3s","4s"], doraIndicator: "3s", expected: "3p", bestDiscards: ["3p","6p"], tip: "保留核心复合形（中膨/四连/亚两面）的弹性，切 3筒（或 6筒）保持 1向听最大进张 27 枚。" },
  { id: "cpx-05", topic: "complex", topicLabel: "复合形与多面听", focus: "ukeire", hand: ["4m","4m","5m","5m","5m","6m","6m","7m","7m","8m","3p","4p","6p","6p"], doraIndicator: "8m", expected: "5m", bestDiscards: ["5m"], tip: "保留核心复合形（中膨/四连/亚两面）的弹性，切 5万保持 1向听最大进张 32 枚。" },
  { id: "cpx-06", topic: "complex", topicLabel: "复合形与多面听", focus: "ukeire", hand: ["4p","4p","4p","5p","5p","6p","6p","7p","7p","8p","2s","4s","6s","7s"], doraIndicator: "C", expected: "2s", bestDiscards: ["2s","7s"], tip: "保留核心复合形（中膨/四连/亚两面）的弹性，切 2索（或 7索）保持 1向听最大进张 29 枚。" },
  { id: "cpx-07", topic: "complex", topicLabel: "复合形与多面听", focus: "ukeire", hand: ["2m","3m","3m","4m","5m","3p","4p","8p","7s","7s","8s","8s","P","P"], doraIndicator: "3p", expected: "8p", bestDiscards: ["8p"], tip: "保留核心复合形（中膨/四连/亚两面）的弹性，切 8筒保持 2向听最大进张 40 枚。" },
  { id: "cpx-08", topic: "complex", topicLabel: "复合形与多面听", focus: "ukeire", hand: ["3m","3m","5m","5m","6m","6m","6m","7m","8m","3p","5pr","3s","4s","7s"], doraIndicator: "1m", expected: "7s", bestDiscards: ["7s"], tip: "保留核心复合形（中膨/四连/亚两面）的弹性，切 7索保持 2向听最大进张 28 枚。" },
  { id: "cpx-09", topic: "complex", topicLabel: "复合形与多面听", focus: "ukeire", hand: ["1m","1m","3m","1p","1p","1p","2s","2s","3s","3s","4s","5s","5sr","6s"], doraIndicator: "4p", expected: "3m", bestDiscards: ["3m"], tip: "保留核心复合形（中膨/四连/亚两面）的弹性，切 3万保持 1向听最大进张 22 枚。" },
  { id: "cpx-10", topic: "complex", topicLabel: "复合形与多面听", focus: "ukeire", hand: ["2m","2m","3m","3m","6m","6m","2s","3s","4s","4s","5s","6s","6s","7s"], doraIndicator: "9p", expected: "7s", bestDiscards: ["7s"], tip: "保留核心复合形（中膨/四连/亚两面）的弹性，切 7索保持 1向听最大进张 23 枚。" },
  { id: "cpx-11", topic: "complex", topicLabel: "复合形与多面听", focus: "ukeire", hand: ["2m","2m","2m","3m","5mr","6m","7m","7m","8m","8m","3p","4p","4p","5p"], doraIndicator: "5m", expected: "3m", bestDiscards: ["3m"], tip: "保留核心复合形（中膨/四连/亚两面）的弹性，切 3万保持 1向听最大进张 33 枚。" },
  { id: "cpx-12", topic: "complex", topicLabel: "复合形与多面听", focus: "ukeire", hand: ["4m","5m","2p","3p","3p","4p","4p","4p","5p","5p","4s","5s","5s","5sr"], doraIndicator: "7p", expected: "4s", bestDiscards: ["4s"], tip: "保留核心复合形（中膨/四连/亚两面）的弹性，切 4索保持 1向听最大进张 30 枚。" },
  { id: "cpx-13", topic: "complex", topicLabel: "复合形与多面听", focus: "ukeire", hand: ["5m","5m","1p","1p","2p","3p","3p","3p","3p","4p","4p","5p","5s","6s"], doraIndicator: "1m", expected: "1p", bestDiscards: ["1p"], tip: "保留核心复合形（中膨/四连/亚两面）的弹性，切 1筒保持 1向听最大进张 22 枚。" },
  { id: "cpx-14", topic: "complex", topicLabel: "复合形与多面听", focus: "ukeire", hand: ["2m","3m","3m","4m","5m","3p","4p","4p","4p","4p","3s","4s","6s","8s"], doraIndicator: "7m", expected: "4p", bestDiscards: ["4p"], tip: "保留核心复合形（中膨/四连/亚两面）的弹性，切 4筒保持 2向听最大进张 54 枚。" },
  { id: "cpx-15", topic: "complex", topicLabel: "复合形与多面听", focus: "ukeire", hand: ["4m","6m","2p","3p","4p","4p","4p","4s","4s","5s","5s","5sr","6s","7s"], doraIndicator: "S", expected: "4s", bestDiscards: ["4s"], tip: "保留核心复合形（中膨/四连/亚两面）的弹性，切 4索保持 1向听最大进张 21 枚。" },
  { id: "cpx-16", topic: "complex", topicLabel: "复合形与多面听", focus: "ukeire", hand: ["4m","5m","3p","3p","2s","2s","3s","3s","3s","4s","4s","5s","5sr","6s"], doraIndicator: "5p", expected: "3s", bestDiscards: ["3s"], tip: "保留核心复合形（中膨/四连/亚两面）的弹性，切 3索保持 1向听最大进张 33 枚。" },
  { id: "cpx-17", topic: "complex", topicLabel: "复合形与多面听", focus: "ukeire", hand: ["2m","3m","1p","2p","2p","2p","3p","3p","4p","4p","7p","7p","7p","9p"], doraIndicator: "2s", expected: "9p", bestDiscards: ["9p"], tip: "保留核心复合形（中膨/四连/亚两面）的弹性，切 9筒保持 1向听最大进张 26 枚。" },
  { id: "cpx-18", topic: "complex", topicLabel: "复合形与多面听", focus: "ukeire", hand: ["4m","4m","4m","5m","3p","4p","4s","4s","5s","5s","5sr","6s","6s","7s"], doraIndicator: "5m", expected: "5m", bestDiscards: ["5m"], tip: "保留核心复合形（中膨/四连/亚两面）的弹性，切 5万保持 1向听最大进张 30 枚。" },
  { id: "gs-01", topic: "good_shape", topicLabel: "一向听好形率", focus: "good_shape", hand: ["5mr","6m","6m","6m","7m","7m","8m","8m","2s","4s","5s","P","P","P"], doraIndicator: "5pr", expected: "2s", bestDiscards: ["2s"], tip: "1 向听优先考虑听牌质量：切 2索好形进张率达 100%（共 30 枚），明显优于低好形分支（最低 27%）。" },
  { id: "gs-02", topic: "good_shape", topicLabel: "一向听好形率", focus: "good_shape", hand: ["6m","8m","5p","6p","7p","7p","8p","8p","9p","9p","7s","F","F","F"], doraIndicator: "4s", expected: "6m", bestDiscards: ["6m","8m"], tip: "1 向听优先考虑听牌质量：切 6万（或 8万）好形进张率达 50%（共 12 枚），明显优于低好形分支（最低 0%）。" },
  { id: "gs-03", topic: "good_shape", topicLabel: "一向听好形率", focus: "good_shape", hand: ["1m","1m","1m","2m","2m","3m","4m","4m","3p","3p","4p","4p","5pr","7p"], doraIndicator: "N", expected: "4m", bestDiscards: ["4m","7p"], tip: "1 向听优先考虑听牌质量：切 4万（或 7筒）好形进张率达 70%（共 27 枚），明显优于低好形分支（最低 0%）。" },
  { id: "gs-04", topic: "good_shape", topicLabel: "一向听好形率", focus: "good_shape", hand: ["1m","2m","2m","3m","3m","6p","8p","3s","3s","3s","4s","4s","5s","5sr"], doraIndicator: "6m", expected: "6p", bestDiscards: ["6p","8p"], tip: "1 向听优先考虑听牌质量：切 6筒（或 8筒）好形进张率达 100%（共 19 枚），明显优于低好形分支（最低 0%）。" },
  { id: "gs-05", topic: "good_shape", topicLabel: "一向听好形率", focus: "good_shape", hand: ["7m","7m","8m","8m","9m","1p","1p","1p","8p","8p","8p","2s","4s","7s"], doraIndicator: "P", expected: "7s", bestDiscards: ["7s"], tip: "1 向听优先考虑听牌质量：切 7索好形进张率达 48%（共 21 枚），明显优于低好形分支（最低 0%）。" },
  { id: "gs-06", topic: "good_shape", topicLabel: "一向听好形率", focus: "good_shape", hand: ["2m","2m","5m","6m","7m","7m","7m","7m","8m","9m","2s","4s","5s","5s"], doraIndicator: "7p", expected: "2s", bestDiscards: ["2s"], tip: "1 向听优先考虑听牌质量：切 2索好形进张率达 100%（共 16 枚），明显优于低好形分支（最低 0%）。" },
  { id: "gs-07", topic: "good_shape", topicLabel: "一向听好形率", focus: "good_shape", hand: ["3s","4s","6s","6s","7s","7s","7s","8s","8s","9s","F","F","F","F"], doraIndicator: "9p", expected: "F", bestDiscards: ["F"], tip: "1 向听优先考虑听牌质量：切 发好形进张率达 100%（共 22 枚），明显优于低好形分支（最低 11%）。" },
  { id: "gs-08", topic: "good_shape", topicLabel: "一向听好形率", focus: "good_shape", hand: ["3m","4m","6p","7p","7p","8p","3s","3s","3s","4s","6s","F","F","F"], doraIndicator: "9p", expected: "6s", bestDiscards: ["6s"], tip: "1 向听优先考虑听牌质量：切 6索好形进张率达 100%（共 21 枚），明显优于低好形分支（最低 0%）。" },
  { id: "gs-09", topic: "good_shape", topicLabel: "一向听好形率", focus: "good_shape", hand: ["1p","1p","1p","2p","3p","3p","5p","1s","3s","4s","5s","5s","5sr","6s"], doraIndicator: "9m", expected: "3p", bestDiscards: ["3p","6s"], tip: "1 向听优先考虑听牌质量：切 3筒（或 6索）好形进张率达 40%（共 10 枚），明显优于低好形分支（最低 0%）。" },
  { id: "gs-10", topic: "good_shape", topicLabel: "一向听好形率", focus: "good_shape", hand: ["4p","5p","5p","5pr","6p","6p","6p","7p","1s","3s","4s","4s","5s","6s"], doraIndicator: "2p", expected: "1s", bestDiscards: ["1s"], tip: "1 向听优先考虑听牌质量：切 1索好形进张率达 100%（共 35 枚），明显优于低好形分支（最低 40%）。" },
  { id: "gs-11", topic: "good_shape", topicLabel: "一向听好形率", focus: "good_shape", hand: ["4m","4m","5mr","6m","6m","8m","1s","1s","1s","7s","8s","W","W","W"], doraIndicator: "3p", expected: "6m", bestDiscards: ["6m"], tip: "1 向听优先考虑听牌质量：切 6万好形进张率达 100%（共 17 枚），明显优于低好形分支（最低 0%）。" },
  { id: "gs-12", topic: "good_shape", topicLabel: "一向听好形率", focus: "good_shape", hand: ["6p","7p","2s","3s","3s","4s","5sr","6s","7s","7s","7s","8s","8s","9s"], doraIndicator: "N", expected: "9s", bestDiscards: ["9s"], tip: "1 向听优先考虑听牌质量：切 9索好形进张率达 100%（共 20 枚），明显优于低好形分支（最低 27%）。" },
  { id: "gs-13", topic: "good_shape", topicLabel: "一向听好形率", focus: "good_shape", hand: ["1m","1m","6m","7m","2p","3p","3p","3p","3p","4p","4p","5pr","3s","5s"], doraIndicator: "4s", expected: "3s", bestDiscards: ["3s","5s"], tip: "1 向听优先考虑听牌质量：切 3索（或 5索）好形进张率达 100%（共 14 枚），明显优于低好形分支（最低 27%）。" },
  { id: "gs-14", topic: "good_shape", topicLabel: "一向听好形率", focus: "good_shape", hand: ["2m","2m","3m","3m","4m","6m","8m","6s","6s","7s","7s","7s","9s","9s"], doraIndicator: "4m", expected: "6s", bestDiscards: ["6s","9s"], tip: "1 向听优先考虑听牌质量：切 6索（或 9索）好形进张率达 40%（共 10 枚），明显优于低好形分支（最低 0%）。" },
  { id: "gs-15", topic: "good_shape", topicLabel: "一向听好形率", focus: "good_shape", hand: ["5m","5mr","6m","6m","7m","7m","7m","8m","3p","4p","4p","5p","7s","8s"], doraIndicator: "4s", expected: "8m", bestDiscards: ["8m"], tip: "1 向听优先考虑听牌质量：切 8万好形进张率达 100%（共 19 枚），明显优于低好形分支（最低 27%）。" },
  { id: "gs-16", topic: "good_shape", topicLabel: "一向听好形率", focus: "good_shape", hand: ["2m","3m","3p","4s","5s","5sr","6s","6s","6s","6s","7s","7s","7s","8s"], doraIndicator: "3s", expected: "5s", bestDiscards: ["5s"], tip: "1 向听优先考虑听牌质量：切 5索好形进张率达 100%（共 22 枚），明显优于低好形分支（最低 0%）。" },
  { id: "gs-17", topic: "good_shape", topicLabel: "一向听好形率", focus: "good_shape", hand: ["2m","3m","3m","3m","4m","4m","5m","5m","2p","3p","3s","3s","4s","5sr"], doraIndicator: "9m", expected: "2m", bestDiscards: ["2m"], tip: "1 向听优先考虑听牌质量：切 2万好形进张率达 100%（共 23 枚），明显优于低好形分支（最低 27%）。" },
  { id: "gs-18", topic: "good_shape", topicLabel: "一向听好形率", focus: "good_shape", hand: ["3m","3m","4m","4m","5m","5m","5mr","6m","3p","4p","4p","5pr","7s","8s"], doraIndicator: "C", expected: "6m", bestDiscards: ["6m"], tip: "1 向听优先考虑听牌质量：切 6万好形进张率达 100%（共 19 枚），明显优于低好形分支（最低 27%）。" },
  { id: "ph-01", topic: "pair_head", topicLabel: "雀头固定与对子", focus: "ukeire", hand: ["3m","4m","5m","9m","9m","2p","2p","3p","4p","4p","4s","4s","F","F"], doraIndicator: "2m", expected: "3m", bestDiscards: ["3m","4m","5m","3p"], tip: "多对子结构下七对子已接近听牌，切 3万（或 4万/5万）兼顾路线转换与有效进张（9 枚）。" },
  { id: "ph-02", topic: "pair_head", topicLabel: "雀头固定与对子", focus: "ukeire", hand: ["3m","4m","8m","8m","1p","2p","3p","4p","4p","8s","8s","9s","C","C"], doraIndicator: "3p", expected: "1p", bestDiscards: ["1p"], tip: "多对子局面先理清雀头候选，切 1筒维持 2向听最大进张 32 枚。" },
  { id: "ph-03", topic: "pair_head", topicLabel: "雀头固定与对子", focus: "ukeire", hand: ["1m","2m","5m","5mr","9m","1p","1p","4p","5pr","6p","3s","3s","N","N"], doraIndicator: "2s", expected: "9m", bestDiscards: ["9m"], tip: "多对子局面先理清雀头候选，切 9万维持 2向听最大进张 27 枚。" },
  { id: "ph-04", topic: "pair_head", topicLabel: "雀头固定与对子", focus: "ukeire", hand: ["1m","2m","3m","7m","7m","8m","8m","1p","1p","7p","7p","8p","8p","9p"], doraIndicator: "P", expected: "7m", bestDiscards: ["7m","8m"], tip: "多对子结构下七对子已接近听牌，切 7万（或 8万）兼顾路线转换与有效进张（19 枚）。" },
  { id: "ph-05", topic: "pair_head", topicLabel: "雀头固定与对子", focus: "ukeire", hand: ["1m","3m","6m","7m","8m","3p","3p","8p","8p","2s","9s","9s","W","W"], doraIndicator: "6s", expected: "2s", bestDiscards: ["2s"], tip: "多对子局面先理清雀头候选，切 2索维持 2向听最大进张 27 枚。" },
  { id: "ph-06", topic: "pair_head", topicLabel: "雀头固定与对子", focus: "ukeire", hand: ["2m","2m","4p","5p","6p","1s","1s","2s","4s","7s","7s","S","N","N"], doraIndicator: "8p", expected: "4s", bestDiscards: ["4s","S"], tip: "多对子局面先理清雀头候选，切 4索（或 南）维持 2向听最大进张 27 枚。" },
  { id: "ph-07", topic: "pair_head", topicLabel: "雀头固定与对子", focus: "ukeire", hand: ["2m","3m","3m","4m","5m","4s","4s","5sr","6s","6s","8s","8s","E","E"], doraIndicator: "W", expected: "4s", bestDiscards: ["4s"], tip: "多对子结构下七对子已接近听牌，切 4索兼顾路线转换与有效进张（15 枚）。" },
  { id: "ph-08", topic: "pair_head", topicLabel: "雀头固定与对子", focus: "ukeire", hand: ["2m","2m","4m","4m","1p","4p","4p","5p","6p","7p","1s","1s","4s","5s"], doraIndicator: "7m", expected: "1p", bestDiscards: ["1p"], tip: "多对子局面先理清雀头候选，切 1筒维持 2向听最大进张 35 枚。" },
  { id: "ph-09", topic: "pair_head", topicLabel: "雀头固定与对子", focus: "ukeire", hand: ["1m","1m","4m","4m","2p","3p","5p","6p","7p","8p","2s","2s","N","N"], doraIndicator: "1p", expected: "5p", bestDiscards: ["5p","8p"], tip: "多对子局面先理清雀头候选，切 5筒（或 8筒）维持 2向听最大进张 30 枚。" },
  { id: "ph-10", topic: "pair_head", topicLabel: "雀头固定与对子", focus: "ukeire", hand: ["2m","3m","4m","7m","7m","6p","6p","7p","8p","8p","3s","3s","9s","9s"], doraIndicator: "F", expected: "2m", bestDiscards: ["2m","3m","4m","7p"], tip: "多对子结构下七对子已接近听牌，切 2万（或 3万/4万）兼顾路线转换与有效进张（9 枚）。" },
  { id: "ph-11", topic: "pair_head", topicLabel: "雀头固定与对子", focus: "ukeire", hand: ["4m","5m","6m","4p","4p","6p","7p","7p","9p","4s","4s","P","F","F"], doraIndicator: "2s", expected: "9p", bestDiscards: ["9p","P"], tip: "多对子局面先理清雀头候选，切 9筒（或 白）维持 2向听最大进张 31 枚。" },
  { id: "ph-12", topic: "pair_head", topicLabel: "雀头固定与对子", focus: "ukeire", hand: ["4m","4m","4p","5p","6p","6p","7p","8p","9p","9p","S","S","F","F"], doraIndicator: "2m", expected: "4p", bestDiscards: ["4p","5p","7p","8p"], tip: "多对子结构下七对子已接近听牌，切 4筒（或 5筒/7筒）兼顾路线转换与有效进张（9 枚）。" },
  { id: "ph-13", topic: "pair_head", topicLabel: "雀头固定与对子", focus: "ukeire", hand: ["1m","1m","5m","5m","9m","9m","1s","2s","2s","3s","3s","4s","5s","6s"], doraIndicator: "P", expected: "5s", bestDiscards: ["5s","6s"], tip: "多对子结构下七对子已接近听牌，切 5索（或 6索）兼顾路线转换与有效进张（15 枚）。" },
  { id: "ph-14", topic: "pair_head", topicLabel: "雀头固定与对子", focus: "ukeire", hand: ["1m","1m","6m","7m","8m","6p","8p","1s","7s","7s","9s","9s","N","N"], doraIndicator: "1p", expected: "1s", bestDiscards: ["1s"], tip: "多对子局面先理清雀头候选，切 1索维持 2向听最大进张 31 枚。" },
  { id: "ph-15", topic: "pair_head", topicLabel: "雀头固定与对子", focus: "ukeire", hand: ["3m","5m","6m","6m","1p","1p","3p","8p","8p","2s","3s","4s","5s","5sr"], doraIndicator: "8s", expected: "3m", bestDiscards: ["3m"], tip: "多对子局面先理清雀头候选，切 3万维持 2向听最大进张 35 枚。" },
  { id: "ph-16", topic: "pair_head", topicLabel: "雀头固定与对子", focus: "ukeire", hand: ["4m","5m","6m","6m","8m","8p","8p","1s","1s","2s","2s","3s","S","S"], doraIndicator: "6s", expected: "8m", bestDiscards: ["8m"], tip: "多对子结构下七对子已接近听牌，切 8万兼顾路线转换与有效进张（13 枚）。" },
  { id: "dy-01", topic: "dora_yaku", topicLabel: "宝牌与役牌取舍", focus: "dora_yaku", hand: ["3m","5m","2p","3p","5p","5p","5pr","7p","2s","3s","6s","6s","7s","8s"], doraIndicator: "1s", expected: "6s", bestDiscards: ["6s"], tip: "优先留住 赤宝与宝牌 2索，切 6索在不损失最高进张（44 枚）的前提下保住打点上限。" },
  { id: "dy-02", topic: "dora_yaku", topicLabel: "宝牌与役牌取舍", focus: "dora_yaku", hand: ["5m","5mr","7m","8m","2p","3p","4p","4p","5pr","5s","7s","7s","8s","8s"], doraIndicator: "4m", expected: "5s", bestDiscards: ["5s"], tip: "优先留住 赤宝与宝牌 5万，切 5索在不损失最高进张（41 枚）的前提下保住打点上限。" },
  { id: "dy-03", topic: "dora_yaku", topicLabel: "宝牌与役牌取舍", focus: "dora_yaku", hand: ["2m","6p","7p","2s","4s","4s","4s","5s","5sr","6s","6s","7s","8s","W"], doraIndicator: "2m", expected: "W", bestDiscards: ["W"], tip: "优先留住 赤宝，切 西在不损失最高进张（54 枚）的前提下保住打点上限。" },
  { id: "dy-04", topic: "dora_yaku", topicLabel: "宝牌与役牌取舍", focus: "dora_yaku", hand: ["1m","1m","3m","3m","7m","8m","4p","5p","6p","2s","2s","3s","P","P"], doraIndicator: "9m", expected: "7m", bestDiscards: ["7m","8m"], tip: "优先留住 宝牌 1万与役牌对子，切 7万（或 8万）在不损失最高进张（35 枚）的前提下保住打点上限。" },
  { id: "dy-05", topic: "dora_yaku", topicLabel: "宝牌与役牌取舍", focus: "dora_yaku", hand: ["6m","7m","2p","3p","3p","3p","3p","4p","4p","5p","5p","5pr","4s","5s"], doraIndicator: "9s", expected: "4p", bestDiscards: ["4p"], tip: "优先留住 赤宝，切 4筒在不损失最高进张（28 枚）的前提下保住打点上限。" },
  { id: "dy-06", topic: "dora_yaku", topicLabel: "宝牌与役牌取舍", focus: "dora_yaku", hand: ["3m","3m","3m","5m","5mr","6m","7m","7m","2p","2p","2p","1s","7s","8s"], doraIndicator: "6s", expected: "1s", bestDiscards: ["1s"], tip: "优先留住 赤宝与宝牌 7索，切 1索在不损失最高进张（28 枚）的前提下保住打点上限。" },
  { id: "dy-07", topic: "dora_yaku", topicLabel: "宝牌与役牌取舍", focus: "dora_yaku", hand: ["3m","3m","4m","4m","5mr","3p","4p","6p","4s","4s","5s","5sr","7s","8s"], doraIndicator: "9p", expected: "6p", bestDiscards: ["6p"], tip: "优先留住 赤宝，切 6筒在不损失最高进张（39 枚）的前提下保住打点上限。" },
  { id: "dy-08", topic: "dora_yaku", topicLabel: "宝牌与役牌取舍", focus: "dora_yaku", hand: ["4m","5mr","2p","2p","3p","3p","4p","5p","5pr","7p","8p","7s","7s","8s"], doraIndicator: "7s", expected: "8p", bestDiscards: ["8p"], tip: "优先留住 赤宝与宝牌 8索，切 8筒在不损失最高进张（44 枚）的前提下保住打点上限。" },
  { id: "dy-09", topic: "dora_yaku", topicLabel: "宝牌与役牌取舍", focus: "dora_yaku", hand: ["4m","6m","2p","4p","4p","5pr","5s","5s","5sr","6s","6s","7s","7s","P"], doraIndicator: "1m", expected: "P", bestDiscards: ["P"], tip: "优先留住 赤宝，切 白在不损失最高进张（51 枚）的前提下保住打点上限。" },
  { id: "dy-10", topic: "dora_yaku", topicLabel: "宝牌与役牌取舍", focus: "dora_yaku", hand: ["1m","2m","2m","3m","3m","6m","7m","2p","3p","5p","5pr","6p","7p","9s"], doraIndicator: "E", expected: "9s", bestDiscards: ["9s"], tip: "优先留住 赤宝，切 9索在不损失最高进张（45 枚）的前提下保住打点上限。" },
  { id: "dy-11", topic: "dora_yaku", topicLabel: "宝牌与役牌取舍", focus: "dora_yaku", hand: ["3m","4m","4p","5p","5p","5pr","6p","7p","8p","8p","1s","3s","7s","8s"], doraIndicator: "2m", expected: "8p", bestDiscards: ["8p"], tip: "优先留住 赤宝与宝牌 3万，切 8筒在不损失最高进张（51 枚）的前提下保住打点上限。" },
  { id: "dy-12", topic: "dora_yaku", topicLabel: "宝牌与役牌取舍", focus: "dora_yaku", hand: ["7m","9m","2p","3p","7p","8p","1s","1s","1s","4s","4s","5s","5sr","6s"], doraIndicator: "6s", expected: "7m", bestDiscards: ["7m","9m"], tip: "优先留住 赤宝，切 7万（或 9万）在不损失最高进张（45 枚）的前提下保住打点上限。" },
  { id: "dy-13", topic: "dora_yaku", topicLabel: "宝牌与役牌取舍", focus: "dora_yaku", hand: ["6m","6m","6m","7m","7m","7m","7m","8m","8m","9m","4p","5pr","3s","4s"], doraIndicator: "2p", expected: "8m", bestDiscards: ["8m"], tip: "优先留住 赤宝，切 8万在不损失最高进张（28 枚）的前提下保住打点上限。" },
  { id: "dy-14", topic: "dora_yaku", topicLabel: "宝牌与役牌取舍", focus: "dora_yaku", hand: ["5m","6m","5p","5p","5pr","1s","1s","1s","4s","5s","8s","S","S","S"], doraIndicator: "7m", expected: "8s", bestDiscards: ["8s"], tip: "优先留住 赤宝与役牌对子，切 8索在不损失最高进张（27 枚）的前提下保住打点上限。" },
  { id: "dy-15", topic: "dora_yaku", topicLabel: "宝牌与役牌取舍", focus: "dora_yaku", hand: ["1p","4p","5p","5p","6p","6p","4s","4s","5s","5sr","6s","C","C","C"], doraIndicator: "4p", expected: "1p", bestDiscards: ["1p"], tip: "优先留住 赤宝与宝牌 5筒与役牌对子，切 1筒在不损失最高进张（29 枚）的前提下保住打点上限。" },
  { id: "wc-01", topic: "wait_choice", topicLabel: "听牌选张与立直", focus: "wait_choice", hand: ["2s","2s","4s","4s","5s","5s","5s","5sr","6s","6s","6s","7s","7s","8s"], doraIndicator: "W", expected: "5s", bestDiscards: ["5s"], tip: "听牌选张以听口宽度为准：切 5索听 3索、6索、9索，剩余 9 枚（优于其他 5 枚听口）。" },
  { id: "wc-02", topic: "wait_choice", topicLabel: "听牌选张与立直", focus: "wait_choice", hand: ["3m","3m","3m","1p","1p","1p","1p","2p","2p","2p","3p","3p","4p","4p"], doraIndicator: "1s", expected: "1p", bestDiscards: ["1p"], tip: "听牌选张以听口宽度为准：切 1筒听 2筒、3筒、4筒、5筒，剩余 9 枚（优于其他 7 枚听口）。" },
  { id: "wc-03", topic: "wait_choice", topicLabel: "听牌选张与立直", focus: "wait_choice", hand: ["5m","5m","5mr","3s","4s","4s","5s","5sr","7s","7s","7s","S","S","S"], doraIndicator: "E", expected: "4s", bestDiscards: ["4s"], tip: "听牌选张以听口宽度为准：切 4索听 2索、5索、6索，剩余 10 枚（优于其他 7 枚听口）。" },
  { id: "wc-04", topic: "wait_choice", topicLabel: "听牌选张与立直", focus: "wait_choice", hand: ["8m","8m","8m","1s","1s","2s","2s","2s","3s","3s","4s","P","P","P"], doraIndicator: "4m", expected: "3s", bestDiscards: ["3s"], tip: "听牌选张以听口宽度为准：切 3索听 1索、2索、5索，剩余 7 枚（优于其他 5 枚听口）。" },
  { id: "wc-05", topic: "wait_choice", topicLabel: "听牌选张与立直", focus: "wait_choice", hand: ["4s","5s","5s","5sr","6s","6s","6s","7s","7s","7s","8s","8s","8s","8s"], doraIndicator: "7p", expected: "8s", bestDiscards: ["8s"], tip: "听牌选张以听口宽度为准：切 8索听 3索、4索、5索、6索 等，剩余 14 枚（优于其他 13 枚听口）。" },
  { id: "wc-06", topic: "wait_choice", topicLabel: "听牌选张与立直", focus: "wait_choice", hand: ["3m","4m","4m","5m","5m","5m","6m","6m","6m","7m","7m","7m","8m","8m"], doraIndicator: "7p", expected: "5m", bestDiscards: ["5m"], tip: "听牌选张以听口宽度为准：切 5万听 3万、4万、6万、7万 等，剩余 9 枚（优于其他 7 枚听口）。" },
  { id: "wc-07", topic: "wait_choice", topicLabel: "听牌选张与立直", focus: "wait_choice", hand: ["1m","2m","2m","2m","2m","3m","3m","3m","4m","4m","5m","5m","5mr","6m"], doraIndicator: "1s", expected: "5m", bestDiscards: ["5m"], tip: "听牌选张以听口宽度为准：切 5万听 1万、3万、4万、6万 等，剩余 13 枚（优于其他 12 枚听口）。" },
  { id: "wc-08", topic: "wait_choice", topicLabel: "听牌选张与立直", focus: "wait_choice", hand: ["6m","6m","6m","1s","1s","2s","2s","3s","3s","4s","5s","C","C","C"], doraIndicator: "9s", expected: "6m", bestDiscards: ["6m","C"], tip: "听牌选张以听口宽度为准：切 6万（或 中）听 3索、6索，剩余 6 枚（优于其他 5 枚听口）。" },
  { id: "wc-09", topic: "wait_choice", topicLabel: "听牌选张与立直", focus: "wait_choice", hand: ["5m","6m","6m","6m","7m","7m","7m","8m","8m","8m","9m","9m","9m","9m"], doraIndicator: "2p", expected: "9m", bestDiscards: ["9m"], tip: "听牌选张以听口宽度为准：切 9万听 4万、5万、6万、7万 等，剩余 10 枚（优于其他 9 枚听口）。" },
  { id: "wc-10", topic: "wait_choice", topicLabel: "听牌选张与立直", focus: "wait_choice", hand: ["2m","2m","3m","4m","4m","4m","5m","5m","5m","5mr","6m","6m","7m","7m"], doraIndicator: "1m", expected: "2m", bestDiscards: ["2m"], tip: "听牌选张以听口宽度为准：切 2万听 1万、4万、7万、8万，剩余 10 枚（优于其他 6 枚听口）。" },
  { id: "wc-11", topic: "wait_choice", topicLabel: "听牌选张与立直", focus: "wait_choice", hand: ["1p","1p","1p","5s","6s","6s","7s","7s","7s","8s","8s","S","S","S"], doraIndicator: "2s", expected: "6s", bestDiscards: ["6s"], tip: "听牌选张以听口宽度为准：切 6索听 4索、7索、8索，剩余 7 枚（优于其他 6 枚听口）。" },
  { id: "wc-12", topic: "wait_choice", topicLabel: "听牌选张与立直", focus: "wait_choice", hand: ["1p","2p","3p","3p","4p","4p","5p","5p","7p","7p","7p","C","C","C"], doraIndicator: "8m", expected: "1p", bestDiscards: ["1p","4p"], tip: "听牌选张以听口宽度为准：切 1筒（或 4筒）听 2筒、5筒、6筒，剩余 9 枚（优于其他 6 枚听口）。" },
  { id: "wc-13", topic: "wait_choice", topicLabel: "听牌选张与立直", focus: "wait_choice", hand: ["2m","2m","2m","1s","2s","2s","3s","3s","3s","4s","4s","4s","5s","5s"], doraIndicator: "2p", expected: "2s", bestDiscards: ["2s"], tip: "听牌选张以听口宽度为准：切 2索听 1索、3索、4索、5索，剩余 7 枚（优于其他 6 枚听口）。" },
  { id: "wc-14", topic: "wait_choice", topicLabel: "听牌选张与立直", focus: "wait_choice", hand: ["2p","3p","3p","3p","4p","4p","4p","5p","5pr","6p","7p","6s","6s","6s"], doraIndicator: "N", expected: "2p", bestDiscards: ["2p"], tip: "听牌选张以听口宽度为准：切 2筒听 3筒、4筒、5筒、6筒 等，剩余 11 枚（优于其他 9 枚听口）。" },
  { id: "wc-15", topic: "wait_choice", topicLabel: "听牌选张与立直", focus: "wait_choice", hand: ["3p","4p","4p","5p","5p","5pr","6p","6p","7p","7p","8p","8p","9p","9p"], doraIndicator: "3p", expected: "4p", bestDiscards: ["4p"], tip: "听牌选张以听口宽度为准：切 4筒听 2筒、5筒、6筒、8筒 等，剩余 11 枚（优于其他 7 枚听口）。" },
];

export function isCuratedAnswerOptimal(entry, tile) {
  if (!entry || !tile) return false;
  if (Array.isArray(entry.bestDiscards) && entry.bestDiscards.length) {
    return entry.bestDiscards.includes(tile);
  }
  return entry.expected === tile;
}

export function buildCuratedPuzzle(entry) {
  const dora = entry.doraIndicator || '1m';
  const analysis = enrichGoodShape(analyzeDiscards(entry.hand, [dora]), {
    visibleTiles: [dora],
    topN: 14,
  });
  const candidates = analysis.candidates.map(cand => ({
    ...cand,
    isCuratedOptimal: isCuratedAnswerOptimal(entry, cand.tile),
  }));
  return {
    ...analysis,
    candidates,
    doraIndicator: dora,
    curated: entry,
  };
}

export function pickNextCuratedPuzzle(lastIdOrOpts = null, rng = Math.random) {
  const opts = lastIdOrOpts && typeof lastIdOrOpts === 'object'
    ? lastIdOrOpts
    : { lastId: lastIdOrOpts, rng };
  const useRng = typeof opts.rng === 'function' ? opts.rng : rng;
  const topic = opts.topic || 'all';
  const lastId = opts.lastId || null;
  const excludeSet = new Set(Array.isArray(opts.excludeIds) ? opts.excludeIds : opts.excludeIds || []);
  const solvedSet = opts.solvedIds instanceof Set ? opts.solvedIds : new Set(Array.isArray(opts.solvedIds) ? opts.solvedIds : []);
  const onlyUnsolved = Boolean(opts.onlyUnsolved);

  let pool = topic && topic !== 'all'
    ? HEQIE_BANK.filter(p => p.topic === topic)
    : HEQIE_BANK;

  if (onlyUnsolved) {
    pool = pool.filter(p => !solvedSet.has(p.id));
    if (!pool.length) return null;
  }

  let filtered = pool.filter(p => !excludeSet.has(p.id));
  if (!filtered.length) filtered = pool;
  if (lastId && filtered.length > 1) {
    const noLast = filtered.filter(p => p.id !== lastId);
    if (noLast.length) filtered = noLast;
  }
  const chosen = filtered[Math.floor(useRng() * filtered.length) % filtered.length];
  return buildCuratedPuzzle(chosen);
}
