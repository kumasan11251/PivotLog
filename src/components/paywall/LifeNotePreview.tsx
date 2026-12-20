import { useCopy } from '../../i18n';
import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../contexts/AuthContext';
import { getCurrentUser } from '../../services/firebase/auth';
import { fonts, textBase } from '../../theme';
import { loadNotes } from '../../utils/noteStorage';
import { sortNotesForDisplay } from '../../utils/lifeNotes';
import type { NoteKind } from '../../types/note';

// 実際の表紙写真は読み込まず、オーロラの作例を描く。気づきには朝の風景を使う。
function Landscape({ night }: { night: boolean }) {
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none" accessible={false}>
      <Svg width="100%" height="100%" viewBox="0 0 360 160" preserveAspectRatio="none">
        <Defs>
          <LinearGradient id="sky" x1="0%" y1="0%" x2="10%" y2="100%">
            <Stop offset="0%" stopColor={night ? '#102239' : '#e6efe9'} />
            <Stop offset="83%" stopColor={night ? '#347779' : '#fff0d6'} />
          </LinearGradient>
          <LinearGradient id="light" x1="0%" y1="0%" x2="0%" y2="100%">
            <Stop offset="0%" stopColor="#78ebcf" stopOpacity={0} />
            <Stop offset="100%" stopColor="#84ffd0" stopOpacity={0.84} />
          </LinearGradient>
        </Defs>
        <Rect width="360" height="160" fill="url(#sky)" />
        {night ? (
          <>
            {Array.from({ length: 56 }, (_, i) => (
              <Circle key={i} cx={(i * 137) % 360} cy={(i * i * 17 + 9) % 82} r={i % 7 ? 0.5 : 1} fill="#fff" opacity={0.72} />
            ))}
            <Path d="M60 -40 H370 V17 C320 4 303 77 266 57 S219 84 168 74 Q110 68 60 -40" fill="url(#light)" />
            <Path d="M140 -40 H380 V62 Q346 36 302 72 T231 74 Q187 40 140 -40" fill="url(#light)" opacity={0.55} />
          </>
        ) : <Circle cx={300} cy={104} r={27} fill="#f6ca88" />}
        <Path d="M0 107 L46 88 83 101 118 95 166 116 208 96 225 100 270 73 321 104 360 89 V160 H0Z" fill={night ? '#36536a' : '#e0dabe'} />
        <Path d="M0 118 Q65 94 134 119 T260 118 T360 110 V160 H0Z" fill={night ? '#203951' : '#b7cbb9'} />
        <Path d="M0 90 Q55 103 103 128 T240 144 Q300 141 360 113 V160 H0Z" fill={night ? '#10273b' : '#85a69b'} />
        {Array.from({ length: 24 }, (_, i) => (
          <Path key={i} d="M0 0 l-3 10 h2 l-4 9 h3 l-5 10 h14 l-5 -10 h3 l-4 -9 h2Z"
            transform={`translate(${364 - 4 * i} ${85 + i * 1.9 + (i * 7) % 13}) scale(${1.45 - i * 0.035})`}
            fill={night ? '#10273b' : '#85a69b'} />
        ))}
      </Svg>
    </View>
  );
}

function InsightExample() {
  const { t } = useCopy();
  const { user } = useAuth();
  const uid = user?.uid;
  const [example, setExample] = useState<{ uid?: string; body: string }>();
  useEffect(() => {
    let active = true;
    // 本文は端末内だけで扱い、画面遷移パラメーターや計測に含めない。
    if (getCurrentUser()?.uid !== uid) return;
    void loadNotes().then(notes => {
      const body = sortNotesForDisplay(notes, 'insight')[0]?.body.trim();
      if (active && body && getCurrentUser()?.uid === uid) setExample({ uid, body });
    }).catch(() => {}); // キャッシュが読めなければ例文を表示
    return () => { active = false; };
  }, [uid]);
  const body = example?.uid === uid ? example?.body : undefined;
  return (
    <>
      <View style={styles.heading}>
        <Ionicons name="bulb-outline" size={16} color="#39584e" />
        <Text style={[styles.small, styles.ink]}>{t('perspective')}</Text>
        <Text style={[styles.small, styles.ink, { marginLeft: 'auto' }]}>{body ? t('payYourInsight') : t('payExample')}</Text>
      </View>
      <Text style={[styles.message, styles.ink]} numberOfLines={2}>{body || t('noteInsightExample')}</Text>
    </>
  );
}

export function LifeNotePreview({ kind }: { kind: NoteKind }) {
  const { t } = useCopy();
  const wish = kind === 'wish';
  return (
    <View style={styles.scene}>
      <Landscape night={wish} />
      {wish ? (
        <>
          <View style={styles.heading}>
            <Ionicons name="images-outline" size={16} color="white" />
            <Text style={[styles.small, styles.white]}>{t('payCover')}</Text>
          </View>
          <Text style={[styles.message, styles.white]}>{t('payAurora')}</Text>
          <Text style={[styles.small, styles.white]}>{t('payAge')}</Text>
        </>
      ) : <InsightExample />}
    </View>
  );
}

const styles = StyleSheet.create({
  scene: { overflow: 'hidden', borderRadius: 18, padding: 20, paddingBottom: 53, minHeight: 150, marginBottom: 18 },
  heading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 5 },
  small: { ...textBase, fontSize: 12, fontFamily: fonts.family.bold },
  message: { ...textBase, marginVertical: 8, fontSize: 17, lineHeight: 25, fontFamily: fonts.family.bold, maxWidth: '85%' },
  ink: { color: '#223f37' },
  white: { color: '#fff', textShadowColor: '#102239', textShadowRadius: 4 },
});
