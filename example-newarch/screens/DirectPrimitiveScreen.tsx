import * as React from "react";
import {
  View,
  Text,
  Animated,
  StyleSheet,
  Pressable,
  ScrollView,
} from "react-native";
import {
  SharedElement,
  SharedElementTransition,
  nodeFromRef,
  SharedElementNode,
  SharedElementOnMeasureEvent,
} from "@hwhh/react-native-shared-element";

/**
 * Screen A — DIRECT primitive test. NO navigator.
 *
 * This is the load-bearing test for the Fabric native port. It exercises:
 *   - codegenNativeComponent props (nodePosition Float, animation/resize/align Int32)
 *   - the nested startNode/endNode object props + the nodeHandle:0 absence sentinel
 *   - an Animated.Value driving nodePosition per-frame (JS driver)
 *   - the DIRECT onMeasureNode event round-trip
 *   - **Fabric view-tag resolution** — componentViewByTag (iOS) / UIManagerHelper.resolveView
 *     (Android). If resolution works the flying clone matches the real source/target rects
 *     and onMeasure reports NON-ZERO layout + a real contentType. If resolution is broken
 *     (the old viewForReactTag: path) the clone is blank and onMeasure reports zeroes.
 *
 * How to read the result on device:
 *   - Tap "Animate 0<->1": a clone should physically fly between the small top-left card
 *     and the large bottom hero, growing/shrinking. A blank / non-moving overlay = broken
 *     tag resolution.
 *   - The MEASURE panel prints the last onMeasureNode payload per node. width/height must be
 *     non-zero and match the on-screen rects. contentType should be "snapshotView" (plain
 *     View) — never "none" with a zero rect.
 *   - Toggle "Debug" to draw the native measured boxes over the real views.
 */

const SOURCE = { left: 24, top: 24, width: 96, height: 96, radius: 16 };
const HERO = { left: 24, right: 24, height: 260, radius: 32 };

type MeasureMap = { [key: string]: SharedElementOnMeasureEvent["nativeEvent"] };

export default function DirectPrimitiveScreen() {
  const position = React.useRef(new Animated.Value(0)).current;
  const [forward, setForward] = React.useState(true);
  const [debug, setDebug] = React.useState(false);
  const [measures, setMeasures] = React.useState<MeasureMap>({});

  // The shared-element nodes resolved from the two rects + the full-screen ancestor.
  const [sourceNode, setSourceNode] = React.useState<SharedElementNode | null>(
    null
  );
  const [targetNode, setTargetNode] = React.useState<SharedElementNode | null>(
    null
  );
  const ancestorRef = React.useRef<View | null>(null);
  const [ancestorNode, setAncestorNode] =
    React.useState<SharedElementNode | null>(null);

  const captureAncestor = React.useCallback((ref: View | null) => {
    ancestorRef.current = ref;
    setAncestorNode(nodeFromRef(ref, true));
  }, []);

  const toggle = React.useCallback(() => {
    const next = !forward;
    setForward(next);
    Animated.timing(position, {
      toValue: next ? 0 : 1,
      duration: 2500,
      // nodePosition is a custom native prop (not transform/opacity), so it is
      // driven on the JS side; native driver cannot animate arbitrary props.
      useNativeDriver: false,
    }).start();
  }, [forward, position]);

  const onMeasure = React.useCallback((event: SharedElementOnMeasureEvent) => {
    const { nativeEvent } = event;
    setMeasures((prev) => ({ ...prev, [nativeEvent.node]: nativeEvent }));
  }, []);

  const ready = !!sourceNode && !!targetNode && !!ancestorNode;

  return (
    <View style={styles.flex} ref={captureAncestor} collapsable={false}>
      {/* Source card (top-left, small) */}
      <SharedElement onNode={setSourceNode} style={styles.sourceWrap}>
        <View style={styles.sourceCard}>
          <Text style={styles.cardLabel}>SRC</Text>
        </View>
      </SharedElement>

      {/* Target hero (bottom, large) */}
      <SharedElement onNode={setTargetNode} style={styles.heroWrap}>
        <View style={styles.heroCard}>
          <Text style={styles.cardLabel}>HERO</Text>
        </View>
      </SharedElement>

      {/* The flying clone. Only mounted once both endpoints resolved. */}
      {ready ? (
        <SharedElementTransition
          start={{ node: sourceNode, ancestor: ancestorNode }}
          end={{ node: targetNode, ancestor: ancestorNode }}
          position={position}
          animation="move"
          resize="auto"
          align="auto"
          debug={debug}
          onMeasure={onMeasure}
        />
      ) : null}

      {/* Controls + live measure readout */}
      <View pointerEvents="box-none" style={styles.controls}>
        <View style={styles.buttonRow}>
          <Pressable style={styles.button} onPress={toggle}>
            <Text style={styles.buttonText}>Animate 0&lt;-&gt;1</Text>
          </Pressable>
          <Pressable
            style={[styles.button, debug && styles.buttonOn]}
            onPress={() => setDebug((d) => !d)}
          >
            <Text style={styles.buttonText}>Debug {debug ? "ON" : "OFF"}</Text>
          </Pressable>
        </View>

        <ScrollView style={styles.measurePanel}>
          <Text style={styles.measureTitle}>
            onMeasureNode {ready ? "" : "(waiting for nodes...)"}
          </Text>
          {(["startNode", "endNode"] as const).map((key) => {
            const m = measures[key];
            return (
              <Text key={key} style={styles.measureText}>
                {key}:{" "}
                {m
                  ? `${m.contentType} ${Math.round(
                      m.layout.width
                    )}x${Math.round(m.layout.height)} @(${Math.round(
                      m.layout.x
                    )},${Math.round(m.layout.y)}) r=${Math.round(
                      m.style.borderRadius
                    )}`
                  : "-- not measured --"}
              </Text>
            );
          })}
          <Text style={styles.hint}>
            Non-zero WxH + a real contentType == Fabric tag resolution works.
          </Text>
        </ScrollView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: "#101014" },
  sourceWrap: {
    position: "absolute",
    left: SOURCE.left,
    top: SOURCE.top,
    width: SOURCE.width,
    height: SOURCE.height,
  },
  sourceCard: {
    flex: 1,
    backgroundColor: "#4F9BFF",
    borderRadius: SOURCE.radius,
    alignItems: "center",
    justifyContent: "center",
  },
  heroWrap: {
    position: "absolute",
    left: HERO.left,
    right: HERO.right,
    bottom: 200,
    height: HERO.height,
  },
  heroCard: {
    flex: 1,
    backgroundColor: "#FF6B9B",
    borderRadius: HERO.radius,
    alignItems: "center",
    justifyContent: "center",
  },
  cardLabel: { color: "white", fontSize: 18, fontWeight: "600" },
  controls: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    padding: 16,
  },
  buttonRow: { flexDirection: "row", gap: 12, marginBottom: 12 },
  button: {
    backgroundColor: "#2A2A33",
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 12,
  },
  buttonOn: { backgroundColor: "#3A5AFF" },
  buttonText: { color: "white", fontSize: 15, fontWeight: "500" },
  measurePanel: {
    maxHeight: 140,
    backgroundColor: "#00000080",
    borderRadius: 12,
    padding: 12,
  },
  measureTitle: { color: "#9BE8B2", fontSize: 13, marginBottom: 6 },
  measureText: {
    color: "#E0E0E0",
    fontSize: 12,
    fontFamily: "Courier",
    marginBottom: 2,
  },
  hint: { color: "#8A8A96", fontSize: 11, marginTop: 6 },
});
