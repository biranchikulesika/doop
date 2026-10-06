import React from 'react';
import { AppRegistry, Text, View } from 'react-native';
import App from './App';
import { name as appName } from './app.json';

class ErrorBoundary extends React.Component {
  state = { error: null };
  static getDerivedStateFromError(error) {
    return { error };
  }
  componentDidCatch(error, info) {
    console.error('[DOOP_ERROR_BOUNDARY] Caught error:', error, info);
  }
  render() {
    if (this.state.error) {
      return (
        <View style={{ flex: 1, backgroundColor: '#b00020', justifyContent: 'center', alignItems: 'center', padding: 24 }}>
          <Text style={{ color: '#ffffff', fontSize: 22, fontWeight: 'bold', marginBottom: 12 }}>
            App Encountered an Error
          </Text>
          <Text style={{ color: '#ffffff', fontSize: 14, marginBottom: 16 }}>
            {String(this.state.error.message || this.state.error)}
          </Text>
          <Text style={{ color: 'rgba(255,255,255,0.7)', fontSize: 10 }}>
            {String(this.state.error.stack || '')}
          </Text>
        </View>
      );
    }
    return this.props.children;
  }
}

function Root() {
  return (
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  );
}

AppRegistry.registerComponent(appName, () => Root);

