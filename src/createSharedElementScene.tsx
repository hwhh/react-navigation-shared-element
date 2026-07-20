import { nodeFromRef } from "@hwhh/react-native-shared-element";
import { Route, NavigationState } from "@react-navigation/native";
import {
  StackNavigationProp,
  StackCardInterpolationProps,
} from "@react-navigation/stack";
import hoistNonReactStatics from "hoist-non-react-statics";
import * as React from "react";
import { View, StyleSheet } from "react-native";

import { ISharedElementRendererData } from "./SharedElementRendererData";
import SharedElementSceneContext from "./SharedElementSceneContext";
import SharedElementSceneData from "./SharedElementSceneData";
import {
  SharedElementEventSubscription,
  SharedElementSceneComponent,
  SharedElementRoute,
  SharedElementsComponentConfig,
} from "./types";
import { EventEmitter } from "./utils/EventEmitter";

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
});

type PropsType = {
  navigation: StackNavigationProp<any>;
  route: SharedElementRoute;
};

function isValidNavigationState(
  state: Partial<NavigationState>
): state is NavigationState {
  return "index" in state && "routes" in state;
}

// Whether the route KEY lies on the focused path of the navigation state.
// Keys, not names: two stacked instances of the same screen share a name, and
// name comparison makes both accept every focus event, corrupting the
// renderer's focus tracking on pop. Walking the whole focused path (instead of
// only the leaf) also lets a scene that hosts a nested navigator recognize
// focus of its descendants.
function isRouteOnActivePath(state: NavigationState, key: string): boolean {
  const route = state.routes[state.index];
  if (!route) return false;
  if (route.key === key) return true;
  const routeState = route.state as Partial<NavigationState>;
  return route.state && isValidNavigationState(routeState)
    ? isRouteOnActivePath(routeState, key)
    : false;
}

function isActiveRoute(
  navigation: StackNavigationProp<any>,
  route: Route<any>
): boolean {
  const state = navigation.getState() as NavigationState;
  return isRouteOnActivePath(state, route.key);
}

function createSharedElementScene(
  Component: SharedElementSceneComponent,
  sharedElements: SharedElementsComponentConfig | void,
  rendererData: ISharedElementRendererData,
  emitter: EventEmitter,
  AnimationContext: React.Context<StackCardInterpolationProps | undefined>,
  navigatorId: string,
  verbose: boolean
): React.ComponentType<any> {
  const config = {
    Component,
    sharedElements,
    rendererData,
    AnimationContext,
    navigatorId,
    verbose,
  };

  class SharedElementSceneView extends React.PureComponent<PropsType> {
    private subscriptions: {
      [key: string]: SharedElementEventSubscription;
    } = {};
    private sceneData: SharedElementSceneData = new SharedElementSceneData(
      Component,
      () => config.sharedElements || Component.sharedElements,
      this.props.route,
      navigatorId,
      rendererData.nestingDepth,
      verbose
    );

    static readonly config = config;

    componentDidMount() {
      const { navigation } = this.props;
      this.subscriptions = {
        willFocus: emitter.addListener("focus", this.onWillFocus),
        willBlur: emitter.addListener("blur", this.onWillBlur),
        transitionStart: navigation.addListener(
          "transitionStart",
          this.onTransitionStart
        ),
        transitionEnd: navigation.addListener(
          "transitionEnd",
          this.onTransitionEnd
        ),
      };
    }

    private onTransitionStart = (event: any) => {
      const closing: boolean = event.data.closing;
      rendererData.startTransition(
        closing,
        navigatorId,
        rendererData.nestingDepth
      );
      //rendererData.updateSceneState(this.sceneData, "willFocus");
    };

    private onTransitionEnd = ({ data: { closing } }: any) => {
      rendererData.endTransition(
        closing,
        navigatorId,
        rendererData.nestingDepth
      );
    };

    componentWillUnmount() {
      Object.values(this.subscriptions).forEach((unsubscribe) => unsubscribe());
      // Drop this scene from the renderer's scene table on unmount (e.g. a
      // popped screen) so it's unsubscribed and removed immediately rather than
      // lingering until FIFO eviction. `rendererData` is a proxy that forwards
      // to the real renderer via `.source`; fall back to itself when accessed
      // directly.
      const source = (
        rendererData as unknown as {
          source?: ISharedElementRendererData;
        }
      ).source;
      (source ?? rendererData).removeScene?.(this.sceneData);
    }

    render() {
      // console.log('SharedElementSceneView.render');
      return (
        <SharedElementSceneContext.Provider value={this.sceneData}>
          <View
            style={styles.container}
            collapsable={false}
            ref={this.onSetRef}
          >
            <AnimationContext.Consumer>
              {this.onRenderAnimationContext}
            </AnimationContext.Consumer>
            <Component {...this.props} />
          </View>
        </SharedElementSceneContext.Provider>
      );
    }

    private onRenderAnimationContext = (
      value: StackCardInterpolationProps | undefined
    ) => {
      this.sceneData.setAnimimationContextValue(value);
      return null;
    };

    componentDidUpdate() {
      this.sceneData.updateRoute(this.props.route);
    }

    private onSetRef = (ref: any) => {
      this.sceneData.setAncestor(nodeFromRef(ref));
    };

    private onWillFocus = () => {
      const { navigation, route } = this.props;

      //console.log("onWillFocus: ", route);
      if (isActiveRoute(navigation, route)) {
        this.sceneData.updateRoute(route);
        rendererData.updateSceneState(this.sceneData, "willFocus");
        // Defer the didFocus to the next frame so it lands after the initial
        // layout pass (InteractionManager was deprecated in RN 0.86).
        requestAnimationFrame(() => {
          //console.log("onDidFocus: ", this.props.route);
          this.sceneData.updateRoute(this.props.route);
          rendererData.updateSceneState(this.sceneData, "didFocus");
        });
      }
    };

    private onWillBlur = () => {
      const { route } = this.props;

      //console.log("onWillBlur: ", route);
      this.sceneData.updateRoute(route);
      //rendererData.updateSceneState(this.sceneData, "willBlur");
    };
  }

  hoistNonReactStatics(SharedElementSceneView, Component);
  return SharedElementSceneView;
}

export default createSharedElementScene;
