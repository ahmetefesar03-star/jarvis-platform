import { useEffect, useRef, type ComponentType, type Ref } from 'react';
import { StyleSheet, View } from 'react-native';
import { WebView, type WebViewProps } from 'react-native-webview';
import type { AssistantState } from '@jarvis/core';
import { ORB_HTML } from './orb-html.generated';

// Paketin tür tanımında varsayılan genel parametre (undefined) özellikleri "never" yapıyor; düz türle sarıyoruz.
type OrbWebViewRef = { injectJavaScript(script: string): void };
const OrbWebView = WebView as unknown as ComponentType<WebViewProps & { ref?: Ref<OrbWebViewRef> }>;

/**
 * Küre: masaüstüyle AYNI çizim kodu, WebView içinde (GPU hızlandırmalı canvas, 60 fps).
 * React tarafı yalnızca durumu ve ses seviyesini saniyede ~20 kez iletir.
 */
export function Orb({ state, getLevel }: { state: AssistantState; getLevel: () => number }) {
  const ref = useRef<OrbWebViewRef>(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    let last = '';
    const id = setInterval(() => {
      const lvl = Math.max(0, Math.min(1, getLevel() || 0));
      const msg = `${stateRef.current}:${lvl.toFixed(2)}`;
      if (msg === last) return;
      last = msg;
      ref.current?.injectJavaScript(`window.setOrb && window.setOrb(${JSON.stringify(stateRef.current)}, ${lvl.toFixed(3)}); true;`);
    }, 50);
    return () => clearInterval(id);
  }, [getLevel]);

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <OrbWebView
        ref={ref}
        source={{ html: ORB_HTML }}
        originWhitelist={['about:blank']}
        style={styles.web}
        scrollEnabled={false}
        bounces={false}
        overScrollMode="never"
        javaScriptEnabled
        domStorageEnabled={false}
        allowFileAccess={false}
        setSupportMultipleWindows={false}
        onShouldStartLoadWithRequest={(r) => r.url === 'about:blank' || r.url.startsWith('data:')}
        androidLayerType="hardware"
      />
    </View>
  );
}

const styles = StyleSheet.create({ web: { flex: 1, backgroundColor: '#030609' } });
