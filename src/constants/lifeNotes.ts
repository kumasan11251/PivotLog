/**
 * 人生ノートの文言
 * トーンは「ちょっと先を歩いている先輩」。「書きましょう」のような指示系は使わない。
 */
import type { Ionicons } from '@expo/vector-icons';
import type { NoteKind } from '../types/note';

/** 区分の名前（切り替えボタン・上限カードで使う） */
export const NOTE_KIND_LABELS: Record<NoteKind, string> = {
  insight: '気づき',
  wish: '叶えたいこと',
};

/** まだ1件もないときに出す例文 */
export const NOTE_EMPTY_EXAMPLES: Record<NoteKind, string> = {
  insight: '疲れている日ほど、早く寝たほうが次の日がいい',
  wish: 'オーロラを見る（40歳までに）',
};

/** 人生ノートTOPのカードのアイコン */
export const NOTE_KIND_ICONS: Record<NoteKind, keyof typeof Ionicons.glyphMap> = {
  insight: 'bulb-outline',
  wish: 'flag-outline',
};

