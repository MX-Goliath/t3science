import { useGT } from "gt-react-native";
import { Image, StyleSheet, View } from "react-native";
import Animated, { useReducedMotion } from "react-native-reanimated";

import { AppText } from "../../components/ui/AppText";

const sweep = {
  from: { transform: [{ translateX: "0%" as const }] },
  to: { transform: [{ translateX: "-50%" as const }] },
};

export function ImageGenerationCard() {
  const gt = useGT();
  const reducedMotion = useReducedMotion();
  const label = gt("Creating image…");
  return (
    <View
      accessible
      accessibilityLabel={label}
      accessibilityLiveRegion="polite"
      className="mb-2 aspect-square w-80 max-w-full self-start overflow-hidden rounded-2xl bg-black"
    >
      <Animated.Image
        accessible={false}
        source={require("@t3tools/client-runtime/assets/image-generation/wave.png")}
        resizeMode="stretch"
        fadeDuration={0}
        style={[
          styles.wave,
          !reducedMotion && {
            animationName: sweep,
            animationDuration: 5200,
            animationIterationCount: "infinite",
            animationTimingFunction: "linear",
          },
        ]}
      />
      <Image
        accessible={false}
        source={require("@t3tools/client-runtime/assets/image-generation/dots.png")}
        resizeMode="stretch"
        fadeDuration={0}
        style={styles.dots}
      />
      <AppText className="absolute inset-x-5 bottom-4 font-t3-medium text-sm text-white/85">
        {label}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  wave: { position: "absolute", left: 0, top: 0, height: "100%", width: "200%" },
  dots: { position: "absolute", left: 0, top: 0, height: "100%", width: "100%" },
});
