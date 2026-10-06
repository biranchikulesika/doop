/* eslint-env jest */
jest.mock('onnxruntime-react-native', () => ({
  InferenceSession: {
    create: jest.fn().mockResolvedValue({
      inputNames: ['input'],
      outputNames: ['output'],
      run: jest.fn().mockResolvedValue({}),
    }),
  },
  Tensor: jest.fn().mockImplementation((type, data, dims) => ({
    type,
    data,
    dims,
  })),
}));

const { NativeModules } = require('react-native');
NativeModules.Gallery = {
  requiredPermission: jest.fn().mockResolvedValue('android.permission.READ_MEDIA_IMAGES'),
  requestPermission: jest.fn().mockResolvedValue(true),
  listImages: jest.fn().mockResolvedValue([]),
  decodeImage: jest.fn().mockResolvedValue({ width: 100, height: 100, rgba: '' }),
  cropThumbnail: jest.fn().mockResolvedValue({ uri: 'file:///thumb.jpg' }),
  readText: jest.fn().mockResolvedValue(null),
  writeText: jest.fn().mockResolvedValue(true),
  getModelPath: jest.fn().mockResolvedValue('/path/to/model'),
};
