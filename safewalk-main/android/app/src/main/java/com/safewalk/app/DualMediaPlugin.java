package com.safewalk.app;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.hardware.camera2.CameraCaptureSession;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraDevice;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.CaptureRequest;
import android.hardware.camera2.params.StreamConfigurationMap;
import android.media.MediaRecorder;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.util.Log;
import android.util.Size;
import android.view.Surface;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.File;
import java.util.Collections;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

@CapacitorPlugin(
    name = "DualMedia",
    permissions = {
        @Permission(alias = "camera", strings = { Manifest.permission.CAMERA }),
        @Permission(alias = "audio", strings = { Manifest.permission.RECORD_AUDIO })
    }
)
public class DualMediaPlugin extends Plugin {
    private static final String TAG = "SafeWalkDualMedia";
    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    @PluginMethod
    public void captureDualEvidence(PluginCall call) {
        if (getPermissionState("camera") != PermissionState.GRANTED ||
            getPermissionState("audio") != PermissionState.GRANTED) {
            requestAllPermissions(call, "onPermissionsResult");
            return;
        }
        runCapture(call);
    }

    @PermissionCallback
    private void onPermissionsResult(PluginCall call) {
        if (getPermissionState("camera") != PermissionState.GRANTED) {
            call.reject("Camera permission denied");
            return;
        }
        runCapture(call);
    }

    private void runCapture(PluginCall call) {
        final String alertId = call.getString("alertId", String.valueOf(System.currentTimeMillis()));
        final int perCamMs = call.getInt("durationMs", 5000);
        final boolean hasAudio = ContextCompat.checkSelfPermission(getContext(), Manifest.permission.RECORD_AUDIO)
                == PackageManager.PERMISSION_GRANTED;

        executor.execute(() -> {
            HandlerThread ht = new HandlerThread("DualCamThread");
            ht.start();
            Handler handler = new Handler(ht.getLooper());
            try {
                CameraManager cm = (CameraManager) getContext().getSystemService(Context.CAMERA_SERVICE);
                if (cm == null) {
                    call.reject("CameraManager unavailable");
                    return;
                }

                String backId = findCameraId(cm, CameraCharacteristics.LENS_FACING_BACK);
                String frontId = findCameraId(cm, CameraCharacteristics.LENS_FACING_FRONT);

                File dir = new File(getContext().getFilesDir(), "sos_evidence");
                if (!dir.exists()) dir.mkdirs();

                File backFile = new File(dir, "sos_" + alertId + "_back.mp4");
                File frontFile = new File(dir, "sos_" + alertId + "_front.mp4");

                boolean concurrent = false;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && backId != null && frontId != null) {
                    try {
                        Set<Set<String>> sets = cm.getConcurrentCameraIds();
                        for (Set<String> s : sets) {
                            if (s.contains(backId) && s.contains(frontId)) {
                                concurrent = true;
                                break;
                            }
                        }
                    } catch (Exception ignored) {
                    }
                }

                String savedBack = null;
                String savedFront = null;

                if (concurrent) {
                    CountDownLatch bothLatch = new CountDownLatch(2);
                    AtomicReference<String> backRes = new AtomicReference<>();
                    AtomicReference<String> frontRes = new AtomicReference<>();
                    Thread tBack = new Thread(() -> {
                        if (recordSingleCamera(cm, backId, backFile, perCamMs, hasAudio, handler)) {
                            backRes.set(backFile.getAbsolutePath());
                        }
                        bothLatch.countDown();
                    });
                    Thread tFront = new Thread(() -> {
                        if (recordSingleCamera(cm, frontId, frontFile, perCamMs, false, handler)) {
                            frontRes.set(frontFile.getAbsolutePath());
                        }
                        bothLatch.countDown();
                    });
                    tBack.start();
                    tFront.start();
                    bothLatch.await(perCamMs + 8000L, TimeUnit.MILLISECONDS);
                    savedBack = backRes.get();
                    savedFront = frontRes.get();
                }

                if (!concurrent || (savedBack == null && savedFront == null)) {
                    concurrent = false;
                    if (backId != null && recordSingleCamera(cm, backId, backFile, perCamMs, hasAudio, handler)) {
                        savedBack = backFile.getAbsolutePath();
                    }
                    if (frontId != null && recordSingleCamera(cm, frontId, frontFile, perCamMs, hasAudio, handler)) {
                        savedFront = frontFile.getAbsolutePath();
                    }
                }

                JSObject res = new JSObject();
                if (savedBack != null) res.put("backPath", savedBack);
                if (savedFront != null) res.put("frontPath", savedFront);
                res.put("mode", concurrent ? "concurrent" : "sequential");
                res.put("durationSec", (perCamMs * 2) / 1000);
                call.resolve(res);
            } catch (Exception e) {
                Log.e(TAG, "Dual capture error", e);
                call.reject("Dual capture failed: " + e.getMessage());
            } finally {
                ht.quitSafely();
            }
        });
    }

    private String findCameraId(CameraManager cm, int lensFacing) {
        try {
            for (String id : cm.getCameraIdList()) {
                CameraCharacteristics chars = cm.getCameraCharacteristics(id);
                Integer facing = chars.get(CameraCharacteristics.LENS_FACING);
                if (facing != null && facing == lensFacing) return id;
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    private Size chooseVideoSize(CameraManager cm, String cameraId) {
        try {
            CameraCharacteristics chars = cm.getCameraCharacteristics(cameraId);
            StreamConfigurationMap map = chars.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
            if (map != null) {
                Size[] sizes = map.getOutputSizes(MediaRecorder.class);
                if (sizes != null) {
                    for (Size s : sizes) {
                        if (s.getWidth() <= 1280 && s.getHeight() <= 720 && s.getWidth() >= 480) {
                            return s;
                        }
                    }
                    if (sizes.length > 0) return sizes[0];
                }
            }
        } catch (Exception ignored) {
        }
        return new Size(640, 480);
    }

    @SuppressWarnings("MissingPermission")
    private boolean recordSingleCamera(
            CameraManager cm,
            String cameraId,
            File outputFile,
            int durationMs,
            boolean withAudio,
            Handler handler) {
        final AtomicReference<CameraDevice> devRef = new AtomicReference<>();
        final AtomicReference<CameraCaptureSession> sessRef = new AtomicReference<>();
        final CountDownLatch openLatch = new CountDownLatch(1);
        MediaRecorder recorder = null;

        try {
            Size size = chooseVideoSize(cm, cameraId);
            recorder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                    ? new MediaRecorder(getContext())
                    : new MediaRecorder();
            if (withAudio) recorder.setAudioSource(MediaRecorder.AudioSource.MIC);
            recorder.setVideoSource(MediaRecorder.VideoSource.SURFACE);
            recorder.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
            recorder.setOutputFile(outputFile.getAbsolutePath());
            recorder.setVideoEncodingBitRate(1_500_000);
            recorder.setVideoFrameRate(24);
            recorder.setVideoSize(size.getWidth(), size.getHeight());
            recorder.setVideoEncoder(MediaRecorder.VideoEncoder.H264);
            if (withAudio) {
                recorder.setAudioEncoder(MediaRecorder.AudioEncoder.AAC);
                recorder.setAudioEncodingBitRate(96_000);
                recorder.setAudioSamplingRate(44_100);
            }
            CameraCharacteristics chars = cm.getCameraCharacteristics(cameraId);
            Integer orientation = chars.get(CameraCharacteristics.SENSOR_ORIENTATION);
            if (orientation != null) recorder.setOrientationHint(orientation);
            recorder.prepare();

            final Surface surface = recorder.getSurface();
            cm.openCamera(cameraId, new CameraDevice.StateCallback() {
                @Override
                public void onOpened(@NonNull CameraDevice camera) {
                    devRef.set(camera);
                    openLatch.countDown();
                }

                @Override
                public void onDisconnected(@NonNull CameraDevice camera) {
                    camera.close();
                    openLatch.countDown();
                }

                @Override
                public void onError(@NonNull CameraDevice camera, int error) {
                    camera.close();
                    openLatch.countDown();
                }
            }, handler);

            if (!openLatch.await(4000, TimeUnit.MILLISECONDS) || devRef.get() == null) {
                return false;
            }

            CameraDevice cam = devRef.get();
            CountDownLatch sessionLatch = new CountDownLatch(1);
            final MediaRecorder finalRec = recorder;
            cam.createCaptureSession(Collections.singletonList(surface), new CameraCaptureSession.StateCallback() {
                @Override
                public void onConfigured(@NonNull CameraCaptureSession session) {
                    sessRef.set(session);
                    try {
                        CaptureRequest.Builder builder = cam.createCaptureRequest(CameraDevice.TEMPLATE_RECORD);
                        builder.addTarget(surface);
                        session.setRepeatingRequest(builder.build(), null, handler);
                        finalRec.start();
                    } catch (Exception e) {
                        Log.e(TAG, "Capture session start error", e);
                    }
                    sessionLatch.countDown();
                }

                @Override
                public void onConfigureFailed(@NonNull CameraCaptureSession session) {
                    sessionLatch.countDown();
                }
            }, handler);

            if (!sessionLatch.await(4000, TimeUnit.MILLISECONDS) || sessRef.get() == null) {
                return false;
            }

            Thread.sleep(durationMs);
            try { sessRef.get().stopRepeating(); } catch (Exception ignored) {}
            try { recorder.stop(); } catch (Exception ignored) {}
            return outputFile.exists() && outputFile.length() > 0;
        } catch (Exception e) {
            Log.e(TAG, "Single camera capture error for " + cameraId, e);
            return false;
        } finally {
            try { if (sessRef.get() != null) sessRef.get().close(); } catch (Exception ignored) {}
            try { if (devRef.get() != null) devRef.get().close(); } catch (Exception ignored) {}
            try { if (recorder != null) recorder.release(); } catch (Exception ignored) {}
        }
    }
}
