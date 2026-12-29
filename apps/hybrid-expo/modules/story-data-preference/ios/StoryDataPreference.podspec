Pod::Spec.new do |s|
  s.name = 'StoryDataPreference'
  s.version = '1.0.0'
  s.summary = 'Observe the active network’s Low Data Mode for Stories'
  s.author = 'MyBoon'
  s.homepage = 'https://github.com/b-bhu/myboon'
  s.source = { git: 'https://github.com/b-bhu/myboon.git' }
  s.license = 'Proprietary'
  s.platforms = { :ios => '15.1' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'Network'
  s.source_files = '*.swift'
end
