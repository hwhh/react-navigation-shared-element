import * as React from "react";
import { View, Text, Pressable, StyleSheet, StatusBar } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import DirectPrimitiveScreen from "./screens/DirectPrimitiveScreen";
import BindingStackScreen from "./screens/BindingStackScreen";

type Screen = "A" | "B";

export default function App() {
  const [screen, setScreen] = React.useState<Screen>("A");
  return (
    <GestureHandlerRootView style={styles.flex}>
      <SafeAreaProvider>
        <SafeAreaView style={styles.flex} edges={["top"]}>
          <StatusBar barStyle="light-content" />
          <View style={styles.bar}>
            <Toggle label="A · Primitive" active={screen === "A"} onPress={() => setScreen("A")} />
            <Toggle label="B · Binding" active={screen === "B"} onPress={() => setScreen("B")} />
          </View>
          <View style={styles.flex}>
            {screen === "A" ? <DirectPrimitiveScreen /> : <BindingStackScreen />}
          </View>
        </SafeAreaView>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

function Toggle({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[styles.toggle, active && styles.toggleActive]}>
      <Text style={[styles.toggleText, active && styles.toggleTextActive]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  bar: { flexDirection: "row", gap: 8, padding: 8, backgroundColor: "#18181D" },
  toggle: { flex: 1, paddingVertical: 10, borderRadius: 10, backgroundColor: "#26262E", alignItems: "center" },
  toggleActive: { backgroundColor: "#3A5AFF" },
  toggleText: { color: "#B8B8C2", fontSize: 15, fontWeight: "500" },
  toggleTextActive: { color: "white" },
});
