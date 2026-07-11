import * as React from "react";
import {
  View,
  Text,
  ScrollView,
  Pressable,
  StyleSheet,
} from "react-native";
import { NavigationContainer } from "@react-navigation/native";
import {
  createSharedElementStackNavigator,
  SharedElement,
} from "react-navigation-shared-element";

/**
 * Screen B — BINDING smoke test. Uses createSharedElementStackNavigator (the JS
 * @react-navigation/stack v8-alpha the binding wraps). A list -> detail push shares
 * one <SharedElement id>. This proves the v6 -> v8 React-Navigation binding fixes
 * (single-TypeBag createNavigatorFactory, useLocale direction, animation string prop,
 * forwarded layout/router/screenListeners) AND that the primitive is driven correctly
 * by CardAnimationContext.progress across a real stack transition.
 *
 * Success = tapping a card physically flies the colored tile (and its title) into the
 * detail hero, and back on pop. A hard cut with no flight = binding/primitive wiring
 * broken.
 */

type Item = { id: string; title: string; color: string };

const ITEMS: Item[] = [
  { id: "aqua", title: "Aqua", color: "#22B8CF" },
  { id: "grape", title: "Grape", color: "#845EF7" },
  { id: "coral", title: "Coral", color: "#FF6B6B" },
  { id: "lime", title: "Lime", color: "#82C91E" },
  { id: "gold", title: "Gold", color: "#FCC419" },
];

const Stack = createSharedElementStackNavigator({
  name: "BindingStack",
  debug: false,
});

function ListScreen({ navigation }: any) {
  return (
    <ScrollView contentContainerStyle={styles.listContent}>
      {ITEMS.map((item) => (
        <Pressable
          key={item.id}
          onPress={() => navigation.navigate("Detail", { item })}
          style={styles.row}
        >
          <SharedElement id={`item.${item.id}.tile`}>
            <View style={[styles.tile, { backgroundColor: item.color }]} />
          </SharedElement>
          <SharedElement id={`item.${item.id}.title`}>
            <Text style={styles.rowTitle}>{item.title}</Text>
          </SharedElement>
        </Pressable>
      ))}
    </ScrollView>
  );
}

function DetailScreen({ route, navigation }: any) {
  const item: Item = route.params.item;
  return (
    <Pressable style={styles.detail} onPress={() => navigation.goBack()}>
      <SharedElement id={`item.${item.id}.tile`}>
        <View style={[styles.hero, { backgroundColor: item.color }]} />
      </SharedElement>
      <SharedElement id={`item.${item.id}.title`}>
        <Text style={styles.detailTitle}>{item.title}</Text>
      </SharedElement>
      <Text style={styles.detailHint}>tap anywhere to go back</Text>
    </Pressable>
  );
}

// The binding calls this on every push/pop to decide which elements to fly.
(DetailScreen as any).sharedElements = (route: any) => {
  const item: Item = route.params.item;
  return [
    { id: `item.${item.id}.tile`, animation: "move", resize: "auto" },
    { id: `item.${item.id}.title`, animation: "fade" },
  ];
};

// A transform-free (fade) card interpolator. This is both the classic
// shared-element look (the element flies; the card doesn't slide) AND required on
// RN 0.86 Android new-arch, whose synchronous-mount transform override asserts on
// the default slide interpolator's animated `transform`.
const fadeCard = ({ current }: any) => ({ cardStyle: { opacity: current.progress } });

export default function BindingStackScreen() {
  return (
    <NavigationContainer>
      <Stack.Navigator screenOptions={{ cardStyleInterpolator: fadeCard }}>
        <Stack.Screen
          name="List"
          component={ListScreen}
          options={{ title: "Shared Element List" }}
        />
        <Stack.Screen
          name="Detail"
          component={DetailScreen}
          options={{ title: "Detail" }}
        />
      </Stack.Navigator>
    </NavigationContainer>
  );
}

const styles = StyleSheet.create({
  listContent: { padding: 16, gap: 12 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
    padding: 12,
    backgroundColor: "#F4F4F6",
    borderRadius: 16,
  },
  tile: { width: 64, height: 64, borderRadius: 16 },
  rowTitle: { fontSize: 22, fontWeight: "600", color: "#1A1A1E" },
  detail: { flex: 1, alignItems: "center", justifyContent: "center", gap: 24 },
  hero: { width: 240, height: 240, borderRadius: 40 },
  detailTitle: { fontSize: 40, fontWeight: "700", color: "#1A1A1E" },
  detailHint: { fontSize: 15, color: "#9A9AA2" },
});
